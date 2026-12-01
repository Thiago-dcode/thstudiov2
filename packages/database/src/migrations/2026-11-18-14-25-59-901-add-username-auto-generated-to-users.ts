import { Alter } from '../lib/facades';


const up = async () => {
  await Alter.table('users').addColumnIfNotExists('username_auto_generated', 'BOOLEAN', {
    default: false
  }).run();

};

const down = async () => {
  await Alter.table('users').dropColumnIfExists('username_auto_generated').run();
};

export { up, down };
