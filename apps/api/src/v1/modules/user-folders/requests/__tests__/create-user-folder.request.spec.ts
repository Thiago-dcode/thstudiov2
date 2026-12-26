import { FOLDER_NAME_MAX_CHARS } from '@repo/common-lib/constants/limits';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateUserFolderRequest } from '../create-user-folder.request';

const errorsFor = async (body: object) =>
  (await validate(plainToInstance(CreateUserFolderRequest, body))).map((error) => error.property);

describe('CreateUserFolderRequest', () => {
  it('accepts a name, with or without a parent UUID', async () => {
    expect(await errorsFor({ name: 'Trips' })).toEqual([]);
    expect(await errorsFor({ name: 'Trips', parent_public_id: '3f0c7a52-6d0e-4c0e-9a55-0d6f6d1b2a11' })).toEqual([]);
  });

  it('trims the name', async () => {
    expect(plainToInstance(CreateUserFolderRequest, { name: '  Trips  ' }).name).toBe('Trips');
  });

  it('rejects a blank or too long name', async () => {
    expect(await errorsFor({ name: '   ' })).toEqual(['name']);
    expect(await errorsFor({ name: 'a'.repeat(FOLDER_NAME_MAX_CHARS + 1) })).toEqual(['name']);
  });

  it('rejects a parent that is not a UUID (numeric ids never come from the client)', async () => {
    expect(await errorsFor({ name: 'Trips', parent_public_id: '42' })).toEqual(['parent_public_id']);
  });
});
