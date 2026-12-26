import { MAX_MEDIA_IDS_FILTER } from '@repo/common-lib/constants/limits';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IndexMediaRequest } from '../requests/index-media.request';
import { IndexUserMediaRequest } from '../requests/index-user-media.request';

/** The app's global ValidationPipe options. */
const OPTIONS = { whitelist: true, forbidNonWhitelisted: false } as const;

const parse = async (query: object) => {
  const dto = plainToInstance(IndexUserMediaRequest, query);
  const errors = await validate(dto, OPTIONS);
  return { dto, errors };
};

describe('IndexUserMediaRequest — ids', () => {
  it.each([
    ['an ids[] array', { ids: ['5', '9'] }],
    ['a comma string', { ids: '5, 9' }],
  ])('AC-1: turns %s into numbers', async (_label: string, query: object) => {
    const { dto, errors } = await parse(query);

    expect(errors).toEqual([]);
    expect(dto.ids).toEqual([5, 9]);
  });

  it('AC-1: accepts a single value', async () => {
    const { dto, errors } = await parse({ ids: '5' });

    expect(errors).toEqual([]);
    expect(dto.ids).toEqual([5]);
  });

  it(`AC-1: accepts ${MAX_MEDIA_IDS_FILTER} ids`, async () => {
    const ids = Array.from({ length: MAX_MEDIA_IDS_FILTER }, (_, i) => String(i + 1));
    const { dto, errors } = await parse({ ids });

    expect(errors).toEqual([]);
    expect(dto.ids).toHaveLength(MAX_MEDIA_IDS_FILTER);
  });

  it('AC-5: leaves ids out when absent', async () => {
    const { dto, errors } = await parse({});

    expect(errors).toEqual([]);
    expect(dto.ids).toBeUndefined();
  });

  it.each([
    ['a non-number', ['x']],
    ['zero', ['0']],
    ['a negative id', ['-1']],
    ['a fraction', ['1.5']],
    ['an empty list', []],
    [`${MAX_MEDIA_IDS_FILTER + 1} ids`, Array.from({ length: MAX_MEDIA_IDS_FILTER + 1 }, (_, i) => String(i + 1))],
  ])('AC-4: rejects %s', async (_label, ids) => {
    const { errors } = await parse({ ids });

    expect(errors.map((error) => error.property)).toEqual(['ids']);
  });

  it('AC-5: the shared IndexMediaRequest drops ids under whitelist', async () => {
    const dto = plainToInstance(IndexMediaRequest, { ids: ['5'] });
    const errors = await validate(dto, OPTIONS);

    expect(errors).toEqual([]);
    expect(dto).not.toHaveProperty('ids');
  });
});
