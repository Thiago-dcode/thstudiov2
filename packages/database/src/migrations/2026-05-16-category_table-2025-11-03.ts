import { Alter, Column, Schema } from '../lib/facades';

const up = async () => {

  //Your migration code here

  await Schema.table('categories').withTimestamps(true).createIfNotExists([
    Column.id(),
    Column.text('tags'),
    Column.string('thumbnail', 255, {
      nullable: true,
    }),
    Column.boolean('is_featured', {
      default: false
    }),
    Column.boolean('is_active', {
      default: true
    }),
    Column.enum('type', 'CATEGORY_TYPE', {
      default: 'DISCIPLINE'
    }),
    Column.string('name', 255, {
      unique: true
    }),
    Column.string('slug', 255, {
      unique: true
    }),
  ]);
  await Alter.table('categories').foreignKeyAdd('parent_id', 'categories', 'id', {
    nullable: true,
  }).run();

  await Schema.table('user_categories').create([
    Column.id(),
    Column.foreignKey('user_id', 'users', 'id', {
      onDelete: 'CASCADE',
      nullable: false,
    }),
    Column.foreignKey('category_id', 'categories', 'id', {
      onDelete: 'CASCADE',
      nullable: false,
    }),
    Column.uniques('UC_user_Category', ['user_id', 'category_id'])
  ]);
  await Schema.table('portfolio_categories').create([
    Column.id(),
    Column.foreignKey('portfolio_id', 'portfolios', 'id', {
      onDelete: 'CASCADE',
      nullable: false,
    }),
    Column.foreignKey('category_id', 'categories', 'id', {
      onDelete: 'CASCADE',
      nullable: false,
    }),
    Column.uniques('UC_portfolio_Category', ['portfolio_id', 'category_id'])
  ]);
  await Schema.table('media_categories').create([
    Column.id(),
    Column.foreignKey('media_id', 'media', 'id', {
      onDelete: 'CASCADE',
      nullable: false,
    }),

    Column.foreignKey('category_id', 'categories', 'id', {
      onDelete: 'CASCADE',
      nullable: false,
    }),
    Column.uniques('UC_media_Category', ['media_id', 'category_id'])
  ]);
  await Schema.table('collection_categories').create([
    Column.id(),
    Column.foreignKey('collection_id', 'collections', 'id', {
      onDelete: 'CASCADE',
      nullable: false,
    }),

    Column.foreignKey('category_id', 'categories', 'id', {
      onDelete: 'CASCADE',
      nullable: false,
    }),
    Column.uniques('UC_collection_Category', ['collection_id', 'category_id'])
  ]);
  await Schema.table('category_translations').createIfNotExists([
    Column.id(),
    Column.string('name'),
    Column.enum('language_code', 'LANGUAGE_CODE'),
    Column.foreignKey('category_id', 'categories', 'id', {
      onDelete: 'CASCADE',
    }),
    Column.uniques('UC_Category_translation', ['language_code', 'category_id'])
  ]);

};

const down = async () => {

  //Your migration rollback code here
  await Schema.table('collection_categories').dropIfExists();
  await Schema.table('media_categories').dropIfExists();
  await Schema.table('portfolio_categories').dropIfExists();
  await Schema.table('user_categories').dropIfExists();
  await Schema.table('category_translations').dropIfExists();
  await Alter.table('categories').dropConstraintIfExists('categories_parent_id_fkey').run();
  await Schema.table('categories').dropIfExists();
};

export { up, down };
