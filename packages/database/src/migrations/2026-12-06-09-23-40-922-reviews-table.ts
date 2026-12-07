import { Column, Schema } from "../lib/facades";

const up = async () => {


  await Schema.table('user_reviews').withTimestamps().createIfNotExists([
    Column.id(),
    Column.uuid('public_id'),
    Column.string('review', 255, {
      nullable: false
    }),
    Column.smallInteger('rate', { nullable: false }),
    // Whether the review is legit enough to show publicly. Starts false: a review (gibberish like
    // "sdofijsdfkj", spam) is only listed once it has been marked valid.
    Column.boolean('is_valid', { nullable: false, default: false }),
    // CASCADE: a hard delete of the user (account deletion, admin force-delete) removes the review.
    // Without an action the FK would block deleting any user who wrote one.
    Column.foreignKey('user_id', 'users', 'id', { nullable: false, onDelete: 'CASCADE' }),
  ]);

  // A user can write many reviews, but only one may be valid (shown publicly). Partial unique index:
  // it only covers valid rows, so invalid drafts never collide. The rate is 1 to 5 in the database too.
  await Schema.raw(`CREATE UNIQUE INDEX uq_user_reviews_one_valid ON user_reviews (user_id) WHERE is_valid = true;`);
  await Schema.raw(`ALTER TABLE user_reviews ADD CONSTRAINT ck_user_reviews_rate CHECK (rate BETWEEN 1 AND 5);`);

  await Schema.table('user_review_translations').withTimestamps().createIfNotExists([
    Column.id(),
    Column.enum('lang', 'LANGUAGE_CODE', { nullable: false }),
    Column.string('review', 255, {
      nullable: false
    }),
    Column.foreignKey('review_id', 'user_reviews', 'id', { nullable: false, onDelete: 'CASCADE' }),
    Column.uniques(['review_id', 'lang']),
  ]);

};

const down = async () => {

  await Schema.table('user_review_translations').dropIfExists();
  await Schema.table('user_reviews').dropIfExists();


};

export { up, down };
