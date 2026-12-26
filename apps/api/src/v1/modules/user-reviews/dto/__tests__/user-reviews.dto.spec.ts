import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateUserReviewDto, IndexUserReviewsDto, MIN_REVIEW_LENGTH, MAX_REVIEW_LENGTH } from '../user-reviews.dto';

const OK = 'I like it a lot, it is great'; // 28 chars, well above the minimum

const errorsFor = async <T extends object>(cls: new () => T, plain: object) =>
  (await validate(plainToInstance(cls, plain))).map((e) => e.property);

describe('CreateUserReviewDto', () => {
  it('accepts a normal review', async () => {
    expect(await errorsFor(CreateUserReviewDto, { review: OK, rate: 5 })).toEqual([]);
  });

  it('rejects a whitespace-only review (trimmed before the length check)', async () => {
    expect(await errorsFor(CreateUserReviewDto, { review: '     ', rate: 3 })).toContain('review');
  });

  it('rejects a review over 255 characters', async () => {
    expect(await errorsFor(CreateUserReviewDto, { review: 'a'.repeat(MAX_REVIEW_LENGTH + 1), rate: 3 })).toContain('review');
  });

  it.each([0, 6, -1, 2.5, 'abc'])('rejects rate %p (only whole stars 1 to 5)', async (rate) => {
    expect(await errorsFor(CreateUserReviewDto, { review: OK, rate })).toContain('rate');
  });

  it.each([1, 5])('accepts the boundary rate %p', async (rate) => {
    expect(await errorsFor(CreateUserReviewDto, { review: OK, rate })).toEqual([]);
  });

  it('trims the stored text', () => {
    expect(plainToInstance(CreateUserReviewDto, { review: `  ${OK}  `, rate: 4 }).review).toBe(OK);
  });

  it(`rejects a review shorter than ${MIN_REVIEW_LENGTH} characters, after trimming`, async () => {
    expect(await errorsFor(CreateUserReviewDto, { review: 'I like it', rate: 4 })).toContain('review');
    expect(await errorsFor(CreateUserReviewDto, { review: `   ${'x'.repeat(MIN_REVIEW_LENGTH - 1)}   `, rate: 4 })).toContain('review');
    expect(await errorsFor(CreateUserReviewDto, { review: 'x'.repeat(MIN_REVIEW_LENGTH), rate: 4 })).toEqual([]);
  });

  it('uses the user-facing message for a too-short review', async () => {
    const errors = await validate(plainToInstance(CreateUserReviewDto, { review: 'hello', rate: 4 }));
    const messages = Object.values(errors.find((e) => e.property === 'review')!.constraints!);
    expect(messages).toContain('Please type a valid review.');
  });
});

describe('IndexUserReviewsDto', () => {
  it('accepts the three operators and rejects anything else', async () => {
    for (const operator of ['<', '>', '=']) {
      expect(await errorsFor(IndexUserReviewsDto, { rate: '3', operator })).toEqual([]);
    }
    expect(await errorsFor(IndexUserReviewsDto, { rate: '3', operator: '; DROP TABLE users' })).toContain('operator');
    expect(await errorsFor(IndexUserReviewsDto, { rate: '3', operator: '>=' })).toContain('operator');
  });

  it('coerces the query-string rate and rejects values outside 1 to 5', async () => {
    expect(await errorsFor(IndexUserReviewsDto, { rate: '4' })).toEqual([]);
    expect(await errorsFor(IndexUserReviewsDto, { rate: '9' })).toContain('rate');
  });
});
