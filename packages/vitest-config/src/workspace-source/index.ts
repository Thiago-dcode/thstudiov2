import { existsSync } from 'node:fs';
import type { Plugin } from 'vite';

/** `<...>/packages/<name>/dist/<rest>.js` → package root + `<rest>`. */
const DIST_FILE = /^(.*[\\/]packages[\\/][^\\/]+)[\\/]dist[\\/](.+)\.js$/;

/**
 * Load workspace packages (`@repo/*`) from their TypeScript source instead of their built `dist`.
 *
 * The built packages are CommonJS, and Node resolves their internal `require()` calls itself, so
 * `vi.mock()` never reaches a module that is only loaded from inside another `@repo/*` package
 * (e.g. the database client, the uuid helper or the logging config). Jest intercepted those through
 * its own module registry. Serving the TS source puts the whole workspace graph through Vite, so a
 * mock applies everywhere — the same behaviour the specs were written against. `dist` must still
 * exist (resolution follows the package `exports`), but it no longer has to be up to date.
 */
export function workspaceSource(scope = '@repo/'): Plugin {
  return {
    name: 'repo:workspace-source',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!source.startsWith(scope)) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      const match = resolved && DIST_FILE.exec(resolved.id);
      if (!match) return null;
      const [, packageRoot, rest] = match;
      // `rootDir: "."` packages keep `src/` inside dist; `rootDir: "src"` packages drop it.
      for (const candidate of [`${packageRoot}/${rest}.ts`, `${packageRoot}/src/${rest}.ts`]) {
        if (existsSync(candidate)) return candidate;
      }
      // Falling back to the CJS dist would silently stop mocks applying inside it.
      throw new Error(`[workspace-source] no TS source for ${resolved.id} (imported as "${source}")`);
    },
  };
}
