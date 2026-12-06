import fs from 'node:fs';
import path from 'node:path';
import { renderMigrationTemplate } from '../scripts/create-migration';

const TEMPLATE = fs.readFileSync(path.resolve(__dirname, '../scripts/utils/migration_template.ts'), 'utf8');

describe('renderMigrationTemplate (AC-18)', () => {
  it('AC-18: without --gen-types the template is returned unchanged', () => {
    expect(renderMigrationTemplate(TEMPLATE)).toBe(TEMPLATE);
    expect(renderMigrationTemplate(TEMPLATE, undefined)).toBe(TEMPLATE);
  });

  it('AC-18: --gen-types user-review adds the gen export once and keeps up/down exported', () => {
    const out = renderMigrationTemplate(TEMPLATE, 'user-review');
    const genLine = "export const gen = { entity: 'user-review' } as const;";
    expect(out.split(genLine)).toHaveLength(2);
    expect(out).toMatch(/export \{ up, down \};/);
    // `gen` is exported alongside `up`/`down`: it sits before the final export line.
    expect(out.indexOf(genLine)).toBeLessThan(out.lastIndexOf('export { up, down };'));
    // Everything else of the template is preserved.
    expect(out.replace(`${genLine}\n\n`, '')).toBe(TEMPLATE);
  });

  it('AC-18: an unsafe entity name is rejected', () => {
    for (const bad of ["x' } as const; evil(); //", 'User_Review', '../x']) {
      expect(() => renderMigrationTemplate(TEMPLATE, bad)).toThrow(/Invalid entity name/);
    }
  });
});
