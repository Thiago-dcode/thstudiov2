import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Schema } from '../lib/facades';

const USERS = TABLES_ENUM.USERS;

// Widening a varchar is metadata-only in Postgres: no table rewrite, no lock held for long.
const up = async () => {
  await Schema.raw(`ALTER TABLE ${USERS} ALTER COLUMN profession TYPE varchar(150);`);
};

// Rolling back cuts professions longer than 100 characters, so the narrower type fits.
const down = async () => {
  await Schema.raw(
    `UPDATE ${USERS} SET profession = left(profession, 100) WHERE length(profession) > 100;`,
  );
  await Schema.raw(`ALTER TABLE ${USERS} ALTER COLUMN profession TYPE varchar(100);`);
};

export { up, down };
