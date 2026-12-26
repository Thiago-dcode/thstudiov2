import 'reflect-metadata';
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MAX_CATEGORIES_MEDIA } from '@repo/common-lib/constants/limits';
import { UpdateFolderMediaRequest } from '../update-folder-media.request';

/** Same transform the global ValidationPipe applies (`transform: true`, no implicit conversion). */
const errorsFor = async (body: unknown) =>
  validate(plainToInstance(UpdateFolderMediaRequest, body as object), { whitelist: true });

const body = (update: unknown, include_children: unknown = false) => ({ include_children, update });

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

describe('UpdateFolderMediaRequest', () => {
  it.each([
    ['include_children false', body({ is_active: false }, false)],
    ['include_children true', body({ is_active: true }, true)],
    ['a title', body({ title: 'Dusk' })],
    ['an empty title (remove)', body({ title: '' })],
    ['a 255 char title', body({ title: 'a'.repeat(255) })],
    ['categories', body({ category_ids: [1, 2] })],
    ['empty categories (clear)', body({ category_ids: [] })],
    ['the category cap', body({ category_ids: ids(MAX_CATEGORIES_MEDIA) })],
    ['a place', body({ location: PLACE })],
    ['location null (clear)', body({ location: null })],
  ])('AC-7: accepts %s', async (_label, input) => {
    expect(await errorsFor(input)).toHaveLength(0);
  });

  it.each([
    ['missing', { update: { is_active: true } }],
    ['null', body({ is_active: true }, null)],
    ['the string "true"', body({ is_active: true }, 'true')],
    ['the number 1', body({ is_active: true }, 1)],
    ['an object', body({ is_active: true }, {})],
  ])('AC-7: rejects include_children that is %s', async (_label, input) => {
    expect((await errorsFor(input)).length).toBeGreaterThan(0);
  });

  it.each([
    ['missing', { include_children: false }],
    ['null', body(null)],
    ['a string', body('title')],
    ['a number', body(1)],
    ['an array', body([{ title: 'x' }])],
  ])('AC-7: rejects an update that is %s', async (_label, input) => {
    expect((await errorsFor(input)).length).toBeGreaterThan(0);
  });

  it.each([
    ['a 256 char title', { title: 'a'.repeat(256) }],
    ['a null title', { title: null }],
    ['a numeric title', { title: 4 }],
    ['categories over the cap', { category_ids: ids(MAX_CATEGORIES_MEDIA + 1) }],
    ['duplicate category ids', { category_ids: [2, 2] }],
    ['null category_ids', { category_ids: null }],
    ['a zero category id', { category_ids: [0] }],
    ['a null is_active', { is_active: null }],
    ['a string is_active', { is_active: 'false' }],
    ['a string location', { location: 'Lisbon' }],
  ])('AC-7: applies the nested PATCH /media/batch rules and rejects %s', async (_label, update) => {
    expect((await errorsFor(body(update))).length).toBeGreaterThan(0);
  });

  describe('through the global ValidationPipe', () => {
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true });
    const run = (value: unknown) =>
      pipe.transform(value, { type: 'body', metatype: UpdateFolderMediaRequest } as never);

    it.each([
      ['a missing include_children', { update: { is_active: true } }],
      ['a string include_children', body({ is_active: true }, 'false')],
      ['a missing update', { include_children: true }],
      ['a null title', body({ title: null })],
      ['a 256 char title', body({ title: 'a'.repeat(256) })],
      ['duplicate category ids', body({ category_ids: [3, 3] })],
      ['too many categories', body({ category_ids: ids(MAX_CATEGORIES_MEDIA + 1) })],
      ['a null is_active', body({ is_active: null })],
    ])('AC-7: %s is a 400 before the handler runs', async (_label, input) => {
      await expect(run(input)).rejects.toBeInstanceOf(BadRequestException);
    });

    it('AC-7: strips keys outside the contract from update and keeps the nested class', async () => {
      const result = (await run(body({ is_active: false, user_id: 99, blocked_at: null }, true))) as UpdateFolderMediaRequest;

      expect(result.include_children).toBe(true);
      expect({ ...result.update }).toEqual({ is_active: false });
    });
  });
});
