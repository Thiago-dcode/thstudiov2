import { Alter } from "../lib/facades";

// One live copy per owner and fingerprint. Tombstoned rows and rows without a fingerprint are
// outside the index, so deleted media and legacy uploads never block a new one.
// Fails loudly if live duplicates already exist: resolve them before migrating.
const up = async () => {
  await Alter.table('media').createIndex(['user_id', 'content_hash'], {
    name: 'uq_media_owner_content_hash_live',
    unique: true,
    where: 'requested_to_delete_at IS NULL AND content_hash IS NOT NULL',
    ifNotExists: true,
  });
};

const down = async () => {
  await Alter.table('media').dropIndex('uq_media_owner_content_hash_live');
};

export { up, down };
