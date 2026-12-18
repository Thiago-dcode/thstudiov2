import { dirname, join } from 'node:path';
import ts from 'typescript';

// Plan backend-lib-split, decision 4: `MediaObjectStore` (@repo/media-compute) is a port that
// backend-lib's `StorageService` must satisfy structurally, with no cast. Vitest does not type
// check, so this compiles a small probe with backend-lib's own tsconfig and reads the diagnostics.

const PKG = join(__dirname, '..', '..', '..', '..');
const PROBE = join(__dirname, '__media_object_store_probe__.ts');

function diagnosticsFor(source: string): string[] {
  const parsed = ts.getParsedCommandLineOfConfigFile(join(PKG, 'tsconfig.json'), { noEmit: true, incremental: false }, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (d) => {
      throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    },
  });
  if (!parsed) throw new Error('could not parse backend-lib tsconfig.json');
  const options = { ...parsed.options, noEmit: true, incremental: false, tsBuildInfoFile: undefined, noUnusedLocals: false };
  const host = ts.createCompilerHost(options);
  const norm = (f: string) => f.replace(/\\/g, '/').toLowerCase();
  const probe = norm(PROBE);
  const getSourceFile = host.getSourceFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const readFile = host.readFile.bind(host);
  host.getSourceFile = (f, lang, ...rest) =>
    norm(f) === probe ? ts.createSourceFile(f, source, lang) : getSourceFile(f, lang, ...rest);
  host.fileExists = (f) => norm(f) === probe || fileExists(f);
  host.readFile = (f) => (norm(f) === probe ? source : readFile(f));
  const program = ts.createProgram({ rootNames: [PROBE], options, host });
  return ts
    .getPreEmitDiagnostics(program)
    .filter((d) => d.file && norm(d.file.fileName) === probe)
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

describe('MediaObjectStore port (AC-4, decision 4)', () => {
  it('AC-4: StorageService is assignable to MediaObjectStore and MediaComputeStores without a cast', () => {
    const errors = diagnosticsFor(`
      import type { MediaObjectStore, MediaComputeStores } from '@repo/media-compute/services/media-compute-service';
      import type { StorageService } from '../storage.service';
      import type { S3StorageService } from '../s3-storage.service';
      declare const storage: StorageService;
      declare const s3: S3StorageService;
      export const asPort: MediaObjectStore = storage;
      export const s3AsPort: MediaObjectStore = s3;
      export const stores: MediaComputeStores = { source: storage, destination: s3 };
    `);
    expect(errors).toEqual([]);
  }, 120_000);

  it('AC-4: the probe is not vacuous: a store missing uploadFile is rejected', () => {
    const errors = diagnosticsFor(`
      import type { MediaObjectStore } from '@repo/media-compute/services/media-compute-service';
      declare const partial: { downloadToFile(p: string, f: string): Promise<void>; write(b: Buffer, p: string): Promise<boolean> };
      export const bad: MediaObjectStore = partial;
    `);
    expect(errors.join('\n')).toMatch(/uploadFile/);
  }, 120_000);

  it('AC-4: the media-compute package source that declares the port is the one the probe resolves', () => {
    const resolved = ts.resolveModuleName(
      '@repo/media-compute/services/media-compute-service',
      PROBE,
      { module: ts.ModuleKind.Node20, moduleResolution: ts.ModuleResolutionKind.Node16 },
      ts.sys,
    ).resolvedModule;
    expect(resolved?.resolvedFileName.replace(/\\/g, '/')).toMatch(/packages\/media-compute\/dist\/src\/services\/media-compute-service\/index\.d\.ts$/);
    expect(dirname(PROBE)).toContain('__tests__');
  });
});
