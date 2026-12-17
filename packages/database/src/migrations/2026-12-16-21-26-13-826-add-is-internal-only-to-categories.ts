import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Alter } from '../lib/facades';

/**
 * Whether a category is restricted to platform administrators (`is_internal_only = true`).
 * Defaults to false so existing categories stay publicly discoverable and assignable.
 */
const up = async () => {
  await Alter.table(TABLES_ENUM.CATEGORIES)
    .addColumnIfNotExists('is_internal_only', 'BOOLEAN', { nullable: false, default: false })
    .run();
};

const down = async () => {
  await Alter.table(TABLES_ENUM.CATEGORIES)
    .dropColumnIfExists('is_internal_only')
    .run();
};

export { up, down };
