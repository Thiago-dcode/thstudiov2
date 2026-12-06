import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import genConfig from '../../../gen.config';
import { registerLines, renderModuleScaffold, renderRegisterPatch } from '../gen/actions/module';
import { resolveConfig } from '../gen/core/config';
import { GENERATED_HEADER_PREFIX, normalizeText } from '../gen/core/naming';
import { applyWrites, planWrites, readTextFile } from '../gen/core/write';

const PACKAGE_DIR = path.resolve(__dirname, '../../..');
const config = resolveConfig(genConfig, PACKAGE_DIR);
const spec = config.entities['user-review']!;
const appModule = config.appModule!;

const IMPORT_LINE = "import { UserReviewsModule } from './v1/modules/user-reviews/user-reviews.module';";
const ENTRY_LINE = 'UserReviewsModule,';

const APP = [
  "import { Module } from '@nestjs/common';",
  "import { UserModule } from './v1/modules/user/user.module';",
  '// gen:imports:start',
  '// gen:imports:end',
  'const API_V1_MODULES = [',
  '  UserModule,',
  '  // gen:modules:start',
  '  // gen:modules:end',
  '];',
  '@Module({ imports: API_V1_MODULES })',
  'export class AppModule {}',
  '',
].join('\n');

const count = (text: string, needle: string) => text.split(needle).length - 1;

describe('renderModuleScaffold (AC-11)', () => {
  const files = renderModuleScaffold(spec);

  it('AC-11: renders exactly the module and the repository, as scaffolds, in the module dir', () => {
    expect(files.map((f) => [path.relative(spec.moduleDir!, f.path), f.mode])).toEqual([
      ['user-reviews.module.ts', 'scaffold'],
      ['user-reviews.repository.ts', 'scaffold'],
    ]);
    const names = files.map((f) => path.basename(f.path)).join(' ');
    expect(names).not.toMatch(/controller|service|processor|request|dto/i);
  });

  it('AC-11: the module provides UserReviewsRepository with no exports and no controllers, and has no header', () => {
    const mod = files[0]!.content;
    expect(mod).toContain('providers: [UserReviewsRepository],');
    expect(mod).toContain('export class UserReviewsModule {}');
    expect(mod).not.toMatch(/exports|controllers/);
    expect(mod.startsWith(GENERATED_HEADER_PREFIX)).toBe(false);
  });

  it('AC-11: the repository is @Injectable, extends the generated base and calls super() in an explicit constructor', () => {
    const repo = files[1]!.content;
    expect(repo).toContain("import { GeneratedUserReviewsRepository } from './generated/user-reviews.repository.base';");
    expect(repo).toMatch(
      /@Injectable\(\)\nexport class UserReviewsRepository extends GeneratedUserReviewsRepository \{\n\s+constructor\(\) \{\n\s+super\(\);\n\s+\}\n\}/,
    );
    expect(repo.startsWith(GENERATED_HEADER_PREFIX)).toBe(false);
  });

  // The real module is hand-edited after it is scaffolded (controller, service, queue...), so it is
  // never compared with a fresh render. What matters is the write-once behavior, checked in a temp dir.
  it('AC-11: a scaffold is written once, equal to the render, and a hand-edited file is never overwritten', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gen-module-'));
    try {
      const fresh = renderModuleScaffold({ ...spec, moduleDir: dir });

      applyWrites(planWrites(fresh, readTextFile));
      for (const file of fresh) expect(normalizeText(fs.readFileSync(file.path, 'utf8'))).toBe(file.content);

      const moduleFile = fresh[0]!.path;
      fs.writeFileSync(moduleFile, '// hand-edited\n');
      const second = planWrites(fresh, readTextFile);

      expect(second.map((item) => item.status)).toEqual(['skip', 'skip']);
      applyWrites(second);
      expect(fs.readFileSync(moduleFile, 'utf8')).toBe('// hand-edited\n');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('renderRegisterPatch (AC-12)', () => {
  it('AC-12: registerLines are the exact import and array entry from the plan', () => {
    expect(registerLines(appModule, spec)).toEqual([IMPORT_LINE, ENTRY_LINE]);
  });

  it('AC-12: inserts exactly one import and one entry, each between its markers', () => {
    const patch = renderRegisterPatch(APP, appModule, spec)!;
    expect(patch.lines).toEqual([IMPORT_LINE, ENTRY_LINE]);
    const out = patch.content;
    expect(count(out, IMPORT_LINE)).toBe(1);
    expect(count(out, ENTRY_LINE)).toBe(1);
    expect(out).toContain(`// gen:imports:start\n${IMPORT_LINE}\n// gen:imports:end`);
    expect(out).toContain(`  // gen:modules:start\n  ${ENTRY_LINE}\n  // gen:modules:end`);
    // Nothing else changed.
    expect(out.replace(`${IMPORT_LINE}\n`, '').replace(`  ${ENTRY_LINE}\n`, '')).toBe(APP);
  });

  it('AC-12: running it again on the patched file is a no-op (null)', () => {
    const once = renderRegisterPatch(APP, appModule, spec)!.content;
    expect(renderRegisterPatch(once, appModule, spec)).toBeNull();
  });

  it('AC-12: no-op when the class is already imported anywhere in the file, even outside the markers', () => {
    const elsewhere = APP.replace(
      "import { UserModule } from './v1/modules/user/user.module';",
      "import { UserModule } from './v1/modules/user/user.module';\nimport { Foo, UserReviewsModule } from './somewhere';",
    );
    expect(renderRegisterPatch(elsewhere, appModule, spec)).toBeNull();
  });

  it('AC-12: a CRLF app module is patched and the output is LF only', () => {
    const out = renderRegisterPatch(APP.replace(/\n/g, '\r\n'), appModule, spec)!.content;
    expect(out).not.toContain('\r');
    expect(count(out, IMPORT_LINE)).toBe(1);
  });

  it.each([
    ['// gen:imports:start'],
    ['// gen:imports:end'],
    ['// gen:modules:start'],
    ['// gen:modules:end'],
  ])('AC-12: a missing %s marker throws', (marker) => {
    const missing = APP.replace(marker, '// removed');
    expect(() => renderRegisterPatch(missing, appModule, spec)).toThrow(/Missing marker/);
  });

  it('AC-12: the real app.module.ts already registers UserReviewsModule exactly once, inside API_V1_MODULES', () => {
    const real = normalizeText(fs.readFileSync(appModule, 'utf8'));
    expect(renderRegisterPatch(real, appModule, spec)).toBeNull();
    expect(count(real, IMPORT_LINE)).toBe(1);
    expect(real).toMatch(/\/\/ gen:imports:start\n[^]*?UserReviewsModule[^]*?\/\/ gen:imports:end/);
    const v1 = real.slice(real.indexOf('const API_V1_MODULES = ['), real.indexOf('];', real.indexOf('const API_V1_MODULES = [')));
    // Other generated modules may sit between the markers too.
    const generated = v1.slice(v1.indexOf('// gen:modules:start'), v1.indexOf('// gen:modules:end'));
    expect(count(generated, 'UserReviewsModule,')).toBe(1);
  });
});
