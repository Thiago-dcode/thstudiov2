import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { JOURNAL_MAX_CATEGORIES, JOURNAL_MIN_CATEGORIES } from '@repo/common-lib/constants/limits';
import { CreateJournalRequest } from '../requests/create-journal.request';
import { UpdateJournalRequest } from '../requests/update-journal.request';

const content = { type: 'doc', content: [] };

const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

const check = async <T extends object>(cls: new () => T, plain: Record<string, unknown>) => {
  const inst = plainToInstance(cls, plain);
  const errors = await validate(inst as object);
  return errors.filter((e) => e.property === 'category_ids');
};

const createWith = (extra: Record<string, unknown> = {}) =>
  check(CreateJournalRequest, { title: 'T', content, ...extra });
const updateWith = (extra: Record<string, unknown> = {}) => check(UpdateJournalRequest, extra);

describe('CreateJournalRequest.category_ids (journal-categories-limit)', () => {
  it('AC-2: missing category_ids is rejected', async () => {
    expect(await createWith()).not.toHaveLength(0);
  });

  it('AC-2: null is rejected', async () => {
    expect(await createWith({ category_ids: null })).not.toHaveLength(0);
  });

  it('AC-2: empty array is rejected with a message naming the range', async () => {
    const errors = await createWith({ category_ids: [] });
    expect(errors).not.toHaveLength(0);
    const messages = errors.flatMap((e) => Object.values(e.constraints ?? {}));
    expect(
      messages.some((m) => m.includes(String(JOURNAL_MIN_CATEGORIES)) && m.includes(String(JOURNAL_MAX_CATEGORIES))),
    ).toBe(true);
  });

  it('AC-2: more than the max is rejected with a message naming the range', async () => {
    const errors = await createWith({ category_ids: ids(JOURNAL_MAX_CATEGORIES + 1) });
    expect(errors).not.toHaveLength(0);
    const messages = errors.flatMap((e) => Object.values(e.constraints ?? {}));
    expect(
      messages.some((m) => m.includes(String(JOURNAL_MIN_CATEGORIES)) && m.includes(String(JOURNAL_MAX_CATEGORIES))),
    ).toBe(true);
  });

  it('AC-2: min and max counts are accepted', async () => {
    expect(await createWith({ category_ids: ids(JOURNAL_MIN_CATEGORIES) })).toHaveLength(0);
    expect(await createWith({ category_ids: ids(JOURNAL_MAX_CATEGORIES) })).toHaveLength(0);
  });

  it('AC-2: duplicate ids are rejected', async () => {
    expect(await createWith({ category_ids: [3, 3] })).not.toHaveLength(0);
  });

  it('AC-2: non-integer and non-positive ids are rejected', async () => {
    expect(await createWith({ category_ids: [0] })).not.toHaveLength(0);
    expect(await createWith({ category_ids: [1.5] })).not.toHaveLength(0);
    expect(await createWith({ category_ids: ['abc'] })).not.toHaveLength(0);
  });

  it('AC-5: multipart JSON string forms parse and then obey the limits', async () => {
    expect(await createWith({ category_ids: '[]' })).not.toHaveLength(0);
    expect(await createWith({ category_ids: '' })).not.toHaveLength(0);
    expect(await createWith({ category_ids: '[1,2,3]' })).not.toHaveLength(0);
    expect(await createWith({ category_ids: '[3]' })).toHaveLength(0);
    expect(await createWith({ category_ids: '[1,2]' })).toHaveLength(0);
    expect(await createWith({ category_ids: '3' })).toHaveLength(0);
    expect(await createWith({ category_ids: '["3"]' })).toHaveLength(0);
  });

  it('AC-5: transform yields numbers from the string form', () => {
    const inst = plainToInstance(CreateJournalRequest, { title: 'T', content, category_ids: '[3]' });
    expect(inst.category_ids).toEqual([3]);
  });
});

describe('UpdateJournalRequest.category_ids (journal-categories-limit)', () => {
  it('AC-3: omitted category_ids passes (untouched)', async () => {
    expect(await updateWith()).toHaveLength(0);
    expect(await updateWith({ title: 'New title' })).toHaveLength(0);
  });

  it('AC-3: explicit undefined passes', async () => {
    expect(await updateWith({ category_ids: undefined })).toHaveLength(0);
  });

  it('AC-3: null is rejected', async () => {
    expect(await updateWith({ category_ids: null })).not.toHaveLength(0);
  });

  it('AC-3: empty array is rejected', async () => {
    expect(await updateWith({ category_ids: [] })).not.toHaveLength(0);
  });

  it('AC-3: more than the max is rejected', async () => {
    expect(await updateWith({ category_ids: ids(JOURNAL_MAX_CATEGORIES + 1) })).not.toHaveLength(0);
  });

  it('AC-3: min and max counts are accepted', async () => {
    expect(await updateWith({ category_ids: ids(JOURNAL_MIN_CATEGORIES) })).toHaveLength(0);
    expect(await updateWith({ category_ids: ids(JOURNAL_MAX_CATEGORIES) })).toHaveLength(0);
  });

  it('AC-3: duplicates are rejected', async () => {
    expect(await updateWith({ category_ids: [2, 2] })).not.toHaveLength(0);
  });

  it('AC-5: multipart string forms obey the limits', async () => {
    expect(await updateWith({ category_ids: '[]' })).not.toHaveLength(0);
    expect(await updateWith({ category_ids: '[1,2,3]' })).not.toHaveLength(0);
    expect(await updateWith({ category_ids: '[3]' })).toHaveLength(0);
    expect(await updateWith({ category_ids: '3' })).toHaveLength(0);
  });
});
