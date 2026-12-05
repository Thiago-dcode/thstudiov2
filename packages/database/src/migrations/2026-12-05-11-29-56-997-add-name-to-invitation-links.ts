import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Alter } from '../lib/facades';

const INVITATION_LINKS = TABLES_ENUM.INVITATION_LINKS;

/**
 * Optional label for an invitation link (who or what it is for), set by the admin on create.
 * Nullable: existing links and links created without a name stay as they are.
 */
const up = async () => {
  await Alter.table(INVITATION_LINKS)
    .addColumnIfNotExists('name', 'VARCHAR(255)', { nullable: true })
    .run();
};

const down = async () => {
  await Alter.table(INVITATION_LINKS)
    .dropColumnIfExists('name')
    .run();
};

export { up, down };
