import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Alter } from '../lib/facades';

const up = async () => {
  await Alter.table(TABLES_ENUM.JOURNALS).renameCol('is_internal', 'is_official');
  await Alter.table(TABLES_ENUM.JOURNALS).dropIndex('uq_journals_internal_slug');
  await Alter.table(TABLES_ENUM.JOURNALS).createIndex(['slug'], {
    name: 'uq_journals_official_slug',
    unique: true,
    where: 'is_official = true',
    ifNotExists: true,
  });
};

const down = async () => {
  await Alter.table(TABLES_ENUM.JOURNALS).dropIndex('uq_journals_official_slug');
  await Alter.table(TABLES_ENUM.JOURNALS).renameCol('is_official', 'is_internal');
  await Alter.table(TABLES_ENUM.JOURNALS).createIndex(['slug'], {
    name: 'uq_journals_internal_slug',
    unique: true,
    where: 'is_internal = true',
    ifNotExists: true,
  });
};

export const gen = { entity: 'journal' } as const;

export { up, down };
