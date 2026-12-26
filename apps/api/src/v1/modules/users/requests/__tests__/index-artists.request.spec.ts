import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { queryParamBuilder } from '@repo/common-lib/utils/query-builder';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IndexArtistsRequest } from '../index-artists.request';

/** Matches the app's global ValidationPipe options. */
const OPTIONS = { whitelist: true, forbidNonWhitelisted: false } as const;

const parse = async (query: object) => {
  const dto = plainToInstance(IndexArtistsRequest, query);
  const errors = await validate(dto, OPTIONS);
  return { dto, errors };
};

describe('IndexArtistsRequest — is_share_ready', () => {
  it('AC-3: defaults is_share_ready to true when omitted', async () => {
    const { dto, errors } = await parse({});

    expect(errors).toEqual([]);
    expect(dto.is_share_ready).toBe(true);
  });

  it.each([
    ['string "true"', 'true'],
    ['string "1"', '1'],
    ['boolean true', true],
    ['number 1', 1],
  ])('AC-3: coerces %s to true', async (_label, value) => {
    const { dto, errors } = await parse({ is_share_ready: value });

    expect(errors).toEqual([]);
    expect(dto.is_share_ready).toBe(true);
  });

  it.each([
    ['string "false"', 'false'],
    ['string "0"', '0'],
    ['boolean false', false],
    ['number 0', 0],
  ])('AC-4: coerces %s to false', async (_label, value) => {
    const { dto, errors } = await parse({ is_share_ready: value });

    expect(errors).toEqual([]);
    expect(dto.is_share_ready).toBe(false);
  });

  it('AC-4: preserves is_share_ready: false end-to-end through queryParamBuilder ("0") into DTO false', async () => {
    const url = queryParamBuilder('/users', {
      search: 'ada',
      paginated: true,
      is_share_ready: false,
    });
    const queryString = url.split('?')[1] ?? '';
    const params = Object.fromEntries(new URLSearchParams(queryString).entries());

    expect(params.is_share_ready).toBe('0');

    const { dto, errors } = await parse(params);

    expect(errors).toEqual([]);
    expect(dto.is_share_ready).toBe(false);
    expect(dto.search).toBe('ada');
    expect(dto.paginated).toBe(true);
  });

  it('AC-3: preserves is_share_ready: true end-to-end through queryParamBuilder ("1") into DTO true', async () => {
    const url = queryParamBuilder('/users', {
      is_share_ready: true,
    });
    const queryString = url.split('?')[1] ?? '';
    const params = Object.fromEntries(new URLSearchParams(queryString).entries());

    expect(params.is_share_ready).toBe('1');

    const { dto, errors } = await parse(params);

    expect(errors).toEqual([]);
    expect(dto.is_share_ready).toBe(true);
  });

  it.each([
    ['"invalid"', 'invalid'],
    ['"yes"', 'yes'],
    ['"no"', 'no'],
    ['"2"', '2'],
    ['empty string', ''],
    ['array ["true"]', ['true']],
    ['array ["0"]', ['0']],
  ])('AC-5: rejects %s with a validation error on is_share_ready', async (_label, value) => {
    const { errors } = await parse({ is_share_ready: value });

    expect(errors.map((error) => error.property)).toEqual(['is_share_ready']);
  });

  it('AC-5: ValidationPipe throws 400 BadRequestException for is_share_ready=invalid', async () => {
    const pipe = new ValidationPipe({ transform: true, whitelist: true });

    await expect(
      pipe.transform(
        { is_share_ready: 'invalid' },
        { type: 'query', metatype: IndexArtistsRequest },
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
