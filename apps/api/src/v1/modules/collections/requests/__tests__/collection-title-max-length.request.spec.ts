import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ENTITY_TITLE_MAX_LENGTH } from '@repo/common-lib/constants/validation';
import { CreateCollectionRequest } from '../create-collection.request';
import { UpdateCollectionRequest } from '../update-collection.request';

const REQUESTS: Array<[string, new () => object]> = [
  ['CreateCollectionRequest', CreateCollectionRequest],
  ['UpdateCollectionRequest', UpdateCollectionRequest],
];

/**
 * Only `title` is sent: `skipMissingProperties` keeps the absent DI-backed validators
 * (`IsUserAuth`, `ModelExist`) from running, and errors are filtered to `title` anyway.
 */
const titleErrors = async (RequestClass: new () => object, plain: Record<string, unknown>) => {
  const errors = await validate(plainToInstance(RequestClass, plain), { skipMissingProperties: true });
  return errors.filter((e) => e.property === 'title');
};

for (const [name, RequestClass] of REQUESTS) describe(`${name}.title (atelier-card-editing-state)`, () => {
  it('AC-L2: rejects a title longer than ENTITY_TITLE_MAX_LENGTH with maxLength', async () => {
    const errors = await titleErrors(RequestClass, { title: 'a'.repeat(ENTITY_TITLE_MAX_LENGTH + 1) });
    expect(errors).toHaveLength(1);
    expect(errors[0].constraints).toHaveProperty('maxLength');
  });

  it('AC-L2: accepts a title of exactly ENTITY_TITLE_MAX_LENGTH', async () => {
    expect(await titleErrors(RequestClass, { title: 'a'.repeat(ENTITY_TITLE_MAX_LENGTH) })).toHaveLength(0);
  });
});
