import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';
import { baseTestOptions, workspaceSource } from '../base/index.js';

/**
 * Vitest preset for NestJS apps (mirrors the old `@repo/jest-config/nest`).
 *
 * Vite's default TS transform does not emit `emitDecoratorMetadata`, and Nest DI resolves
 * constructor params from that metadata, so TS goes through SWC with legacy decorators +
 * decorator metadata instead.
 */
export const nestConfig = defineConfig({
  plugins: [
    workspaceSource(),
    swc.vite({
      module: { type: 'es6' },
      jsc: {
        parser: { syntax: 'typescript', decorators: true },
        transform: { legacyDecorator: true, decoratorMetadata: true },
      },
    }),
  ],
  test: {
    ...baseTestOptions,
    include: ['src/**/*.{spec,test}.ts'],
    coverage: {
      ...baseTestOptions.coverage,
      include: ['src/**/*.ts'],
      exclude: [...baseTestOptions.coverage.exclude, 'src/main.ts', 'src/**/index.ts'],
    },
  },
});
