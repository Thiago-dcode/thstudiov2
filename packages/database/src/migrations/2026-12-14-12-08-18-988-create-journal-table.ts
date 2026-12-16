import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Alter, Column, Schema } from '../lib/facades';

const up = async () => {
  await Schema.table(TABLES_ENUM.JOURNALS).withTimestamps().createIfNotExists([
    Column.id(),
    Column.foreignKey('user_id', TABLES_ENUM.USERS, 'id', {
      nullable: false,
      onDelete: 'CASCADE',
    }),
    Column.string('title', 255, { nullable: false }),
    Column.string('slug', 255, { nullable: false }),
    Column.jsonb('content', { nullable: false }),
    Column.string('cover_image', 500, { nullable: true }),
    Column.boolean('is_internal', { nullable: false, default: false }),
    Column.boolean('is_active', { nullable: false, default: false }),
    Column.timestamp('published_at', { nullable: true }),
    Column.string('seo_title', 70, { nullable: true }),
    Column.string('seo_description', 160, { nullable: true }),
  ]);

  await Alter.table(TABLES_ENUM.JOURNALS).createIndex(['slug'], {
    name: 'uq_journals_internal_slug',
    unique: true,
    where: 'is_internal = true',
    ifNotExists: true,
  });

  await Alter.table(TABLES_ENUM.JOURNALS).createIndex(['user_id', 'slug'], {
    name: 'uq_journals_user_slug',
    unique: true,
    where: 'is_internal = false',
    ifNotExists: true,
  });

  await Alter.table(TABLES_ENUM.JOURNALS).createIndex(['is_internal', 'is_active', 'published_at'], {
    name: 'idx_journals_listing',
    ifNotExists: true,
  });

  await Alter.table(TABLES_ENUM.JOURNALS).createIndex(['user_id', 'is_active'], {
    name: 'idx_journals_user_active',
    ifNotExists: true,
  });

  await Schema.table(TABLES_ENUM.JOURNAL_TRANSLATIONS).withTimestamps().createIfNotExists([
    Column.id(),
    Column.foreignKey('journal_id', TABLES_ENUM.JOURNALS, 'id', {
      nullable: false,
      onDelete: 'CASCADE',
    }),
    Column.enum('language_code', 'LANGUAGE_CODE', { nullable: false }),
    Column.string('title', 255, { nullable: true }),
    Column.jsonb('content', { nullable: true }),
    Column.string('seo_title', 70, { nullable: true }),
    Column.string('seo_description', 160, { nullable: true }),
    Column.uniques(['journal_id', 'language_code'], 'uq_journal_translations_journal_lang'),
  ]);

  await Schema.table(TABLES_ENUM.JOURNAL_CATEGORIES).createIfNotExists([
    Column.id(),
    Column.foreignKey('journal_id', TABLES_ENUM.JOURNALS, 'id', {
      nullable: false,
      onDelete: 'CASCADE',
    }),
    Column.foreignKey('category_id', TABLES_ENUM.CATEGORIES, 'id', {
      nullable: false,
      onDelete: 'CASCADE',
    }),
    Column.uniques(['journal_id', 'category_id'], 'uq_journal_categories_journal_category'),
  ]);
};

const down = async () => {
  await Schema.table(TABLES_ENUM.JOURNAL_CATEGORIES).dropIfExists();
  await Schema.table(TABLES_ENUM.JOURNAL_TRANSLATIONS).dropIfExists();
  await Schema.table(TABLES_ENUM.JOURNALS).dropIfExists();
};

export { up, down };
