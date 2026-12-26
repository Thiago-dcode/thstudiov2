import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MAX_MEDIA_METADATA_BATCH } from '@repo/common-lib/constants/limits';
import { GenerateManyMediaMetadataRequest } from '../generate-many-media-metadata.request';

const errorsFor = async (media: unknown) =>
  validate(plainToInstance(GenerateManyMediaMetadataRequest, { media }), { whitelist: true });

const ids = (length: number) => Array.from({ length }, (_, i) => i + 1);

describe('GenerateManyMediaMetadataRequest', () => {
  it('ADD-2: the metadata batch cap is 20', () => {
    expect(MAX_MEDIA_METADATA_BATCH).toBe(20);
  });

  it('ADD-2: accepts 20 media', async () => {
    expect(await errorsFor(ids(20))).toHaveLength(0);
  });

  it('ADD-2: rejects 21 media, naming the limit', async () => {
    const errors = await errorsFor(ids(21));

    expect(errors).toHaveLength(1);
    expect(errors[0].constraints?.arrayMaxSize).toBe('Up to 20 media can be generated at once');
  });
});
