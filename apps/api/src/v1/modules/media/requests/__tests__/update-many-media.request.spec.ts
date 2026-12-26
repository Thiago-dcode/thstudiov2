import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MAX_CATEGORIES_MEDIA, MAX_MEDIA_UPDATE_BATCH } from '@repo/common-lib/constants/limits';
import { UpdateManyMediaRequest } from '../update-many-media.request';

/** Same transform the global ValidationPipe applies (`transform: true`, no implicit conversion). */
const errorsFor = async (body: unknown) =>
  validate(plainToInstance(UpdateManyMediaRequest, body as object), { whitelist: true });

const body = (update: unknown, media: unknown = [1, 2]) => ({ media, update });

const ids = (length: number) => Array.from({ length }, (_, i) => i + 1);

const PLACE = {
  place_id: 'abc',
  formatted: 'Lisbon, Portugal',
  name: 'Lisbon',
  result_type: 'city',
  latitude: 38.7,
  longitude: -9.1,
  country: 'Portugal',
  country_code: 'pt',
};

describe('UpdateManyMediaRequest', () => {
  it('AC-6: the batch limit is 100', () => {
    expect(MAX_MEDIA_UPDATE_BATCH).toBe(100);
  });

  it.each([
    ['a title', { title: 'Dusk' }],
    ['an empty title (remove)', { title: '' }],
    ['a whitespace title (remove)', { title: '   ' }],
    ['a 255 char title', { title: 'a'.repeat(255) }],
    ['categories', { category_ids: [1, 2] }],
    ['empty categories (clear)', { category_ids: [] }],
    ['the category cap', { category_ids: ids(MAX_CATEGORIES_MEDIA) }],
    ['a place', { location: PLACE }],
    ['location null (clear)', { location: null }],
    ['is_active true', { is_active: true }],
    ['is_active false', { is_active: false }],
  ])('AC-2/AC-3/AC-4/AC-5: accepts %s', async (_label, update) => {
    expect(await errorsFor(body(update))).toHaveLength(0);
  });

  it('AC-6: accepts exactly the batch limit of media', async () => {
    expect(await errorsFor(body({ is_active: true }, ids(MAX_MEDIA_UPDATE_BATCH)))).toHaveLength(0);
  });

  it.each([
    ['null', null],
    ['a number', 5],
    ['an array', ['x']],
    ['256 chars', 'a'.repeat(256)],
  ])('AC-2: rejects a title that is %s', async (_label, title) => {
    expect((await errorsFor(body({ title }))).length).toBeGreaterThan(0);
  });

  it.each([
    ['null', null],
    ['not an array', 3],
    ['over the cap', ids(MAX_CATEGORIES_MEDIA + 1)],
    ['duplicated', [1, 1]],
    ['zero', [0]],
    ['negative', [-1]],
    ['a string id', ['1']],
    ['fractional', [1.5]],
  ])('AC-3: rejects category_ids that are %s', async (_label, category_ids) => {
    expect((await errorsFor(body({ category_ids }))).length).toBeGreaterThan(0);
  });

  it.each([
    ['null', null],
    ['the string "true"', 'true'],
    ['0', 0],
    ['1', 1],
    ['an object', {}],
  ])('AC-5: rejects is_active that is %s', async (_label, is_active) => {
    expect((await errorsFor(body({ is_active }))).length).toBeGreaterThan(0);
  });

  it.each([
    ['a string', 'Lisbon'],
    ['an empty object', {}],
    ['a place missing its place_id', { ...PLACE, place_id: undefined }],
  ])('AC-4: rejects a location that is %s', async (_label, location) => {
    expect((await errorsFor(body({ location }))).length).toBeGreaterThan(0);
  });

  it.each([
    ['missing', { media: [1] }],
    ['null', body(null)],
    ['a string', body('title')],
    ['a number', body(1)],
    ['an array', body([{ title: 'x' }, 5])],
  ])('AC-6: rejects an update that is %s', async (_label, input) => {
    expect((await errorsFor(input)).length).toBeGreaterThan(0);
  });

  it.each([
    ['missing', undefined],
    ['null', null],
    ['not an array', 1],
    ['empty', []],
    ['over the limit', ids(MAX_MEDIA_UPDATE_BATCH + 1)],
    ['containing 0', [0]],
    ['containing a negative id', [-4]],
    ['containing a fraction', [1.5]],
    ['containing a non-number', ['abc']],
    ['containing null', [null]],
  ])('AC-6: rejects media that is %s', async (_label, media) => {
    expect((await errorsFor({ media, update: { is_active: true } })).length).toBeGreaterThan(0);
  });
});
