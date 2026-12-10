import { Alter } from "../lib/facades";

const up = async () => {

  await Alter.table('media').addColumnIfNotExists('content_hash', 'TEXT', {
    nullable: true,
    default: null
  }).run();

};

const down = async () => {

  await Alter.table('media').dropColumnIfExists('content_hash').run();
};

export { up, down };
