import { fileURLToPath } from 'node:url';
import { nestConfig } from '@repo/vitest-config/nest';
import { defineConfig, mergeConfig } from 'vitest/config';

export default mergeConfig(
  nestConfig,
  defineConfig({
    resolve: {
      // Absolute `src/...` imports, same as the `src/*` path in tsconfig.json.
      alias: { src: fileURLToPath(new URL('./src', import.meta.url)) },
    },
    test: {
      setupFiles: ['test/vitest.setup.ts'],
    },
  }),
);
