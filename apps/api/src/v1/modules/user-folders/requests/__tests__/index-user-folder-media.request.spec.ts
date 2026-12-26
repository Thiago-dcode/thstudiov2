import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IndexUserFolderMediaRequest } from '../index-user-folder-media.request';

const parse = (query: object) => plainToInstance(IndexUserFolderMediaRequest, query);
const errorsFor = async (query: object) =>
  (await validate(parse(query), { whitelist: true })).map((error) => error.property);

describe('IndexUserFolderMediaRequest', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true });
  const transformQuery = (value: object) => pipe.transform(value, { type: 'query', metatype: IndexUserFolderMediaRequest });

  it.each([1, 45, 125])('keeps limit=%i as a number without enabling pagination', async (limit) => {
    const request: IndexUserFolderMediaRequest = await transformQuery({ limit: String(limit), with_usage_counts: '1' });
    expect(request).toMatchObject({ limit, paginated: false });
    expect(request).not.toHaveProperty('with_usage_counts');
  });

  it.each(['0', '-1', '1.5', '126', '', 'x', ['1', '2']])('rejects invalid limit %j with 400', async (limit) => {
    await expect(transformQuery({ limit })).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([
    ['true', true],
    ['1', true],
    ['false', false],
    ['0', false],
  ])('AC-3: includeChildren=%j is transformed to %s', async (raw, expected) => {
    const request = parse({ includeChildren: raw });

    expect(request.includeChildren).toBe(expected);
    expect(await errorsFor({ includeChildren: raw })).toEqual([]);
  });

  it('AC-3: includeChildren is optional', async () => {
    expect(parse({}).includeChildren).toBeUndefined();
    expect(await errorsFor({})).toEqual([]);
  });

  it.each(['yes', 'no', '', 'TRUE', 'False', '2', 'null', 'undefined'])('AC-3: includeChildren=%j is rejected', async (raw) => {
    expect(await errorsFor({ includeChildren: raw })).toEqual(['includeChildren']);
  });

  it.each(['yes', 'trueish', '2'])('AC-3: invalid paginated=%j is rejected', async (paginated) => {
    expect(await errorsFor({ paginated })).toEqual(['paginated']);
  });

  it('AC-3: offset pagination query values are transformed and validated', async () => {
    const request = parse({ paginated: '1', page: '2', per_page: '5' });

    expect(request).toMatchObject({ paginated: true, page: 2, per_page: 5 });
    expect(await errorsFor({ paginated: '1', page: '2', per_page: '5' })).toEqual([]);
    expect(await errorsFor({ page: 'not-a-number' })).toEqual(['page']);
    expect(await errorsFor({ per_page: 'not-a-number' })).toEqual(['per_page']);
  });

  it('accepts the active search, shape and media type filters', async () => {
    const filters = { search: 'sunset & skies', shape: 'LANDSCAPE', media_type: 'IMAGE' };
    const request = parse(filters);

    expect(request).toMatchObject(filters);
    expect(await errorsFor(filters)).toEqual([]);
  });

  it.each([
    ['search', 42],
    ['shape', 'PANORAMA'],
    ['media_type', 'AUDIO'],
  ])('rejects invalid %s filters', async (property, value) => {
    expect(await errorsFor({ [property]: value })).toEqual([property]);
  });

  it('does not expose owner, folder or visibility overrides in the DTO', async () => {
    const request = parse({
      user_id: '999',
      folder_id: '999',
      public_id: 'foreign',
      blocked: 'true',
      completed: 'false',
      is_active: 'false',
    });
    await validate(request, { whitelist: true });

    expect(request).not.toHaveProperty('user_id');
    expect(request).not.toHaveProperty('folder_id');
    expect(request).not.toHaveProperty('public_id');
    expect(request).not.toHaveProperty('blocked');
    expect(request).not.toHaveProperty('completed');
    expect(request).not.toHaveProperty('is_active');
  });
});
