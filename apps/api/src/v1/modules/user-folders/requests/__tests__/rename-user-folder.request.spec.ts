import { FOLDER_NAME_MAX_CHARS } from '@repo/common-lib/constants/limits';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RenameUserFolderRequest } from '../rename-user-folder.request';

const errorsFor = async (body: object) =>
  (await validate(plainToInstance(RenameUserFolderRequest, body))).map((error) => error.property);

describe('RenameUserFolderRequest', () => {
  it('trims the name', () => {
    expect(plainToInstance(RenameUserFolderRequest, { name: '  Trips  ' }).name).toBe('Trips');
  });

  it('accepts a name up to the limit', async () => {
    expect(await errorsFor({ name: 'a'.repeat(FOLDER_NAME_MAX_CHARS) })).toEqual([]);
  });

  it('rejects a blank, too long or non-string name', async () => {
    expect(await errorsFor({ name: '   ' })).toEqual(['name']);
    expect(await errorsFor({ name: 'a'.repeat(FOLDER_NAME_MAX_CHARS + 1) })).toEqual(['name']);
    expect(await errorsFor({ name: 123 })).toEqual(['name']);
  });
});
