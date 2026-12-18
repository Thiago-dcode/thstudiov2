import { fileURLToPath } from 'node:url';
import { baseConfig } from '@repo/vitest-config/base';
import { defineConfig, mergeConfig } from 'vitest/config';

const src = fileURLToPath(new URL('./src', import.meta.url));

export default mergeConfig(
  baseConfig,
  defineConfig({
    resolve: {
      alias: [{ find: /^@\/(.*)$/, replacement: `${src}/$1` }],
    },
  }),
);
