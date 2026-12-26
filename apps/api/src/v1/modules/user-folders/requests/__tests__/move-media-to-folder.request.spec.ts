import 'reflect-metadata';
import { MAX_MEDIA_MOVE_BATCH } from '@repo/common-lib/constants/limits';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MoveMediaToFolderRequest } from '../move-media-to-folder.request';

const errorsFor = async (body: object) =>
  (await validate(plainToInstance(MoveMediaToFolderRequest, body))).map((error) => error.property);

describe('MoveMediaToFolderRequest', () => {
  it('accepts a list of media ids', async () => {
    expect(await errorsFor({ media_ids: [1, 2, 3] })).toEqual([]);
  });

  it('rejects an empty, too long, repeated or non-numeric list', async () => {
    expect(await errorsFor({ media_ids: [] })).toEqual(['media_ids']);
    expect(await errorsFor({ media_ids: Array.from({ length: MAX_MEDIA_MOVE_BATCH + 1 }, (_, i) => i + 1) })).toEqual([
      'media_ids',
    ]);
    expect(await errorsFor({ media_ids: [1, 1] })).toEqual(['media_ids']);
    expect(await errorsFor({ media_ids: ['x'] })).toEqual(['media_ids']);
    expect(await errorsFor({ media_ids: [0] })).toEqual(['media_ids']);
  });
});
