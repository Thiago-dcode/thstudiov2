import { UserCollectionService } from './user-collection.service';
import { CollectionRepository } from '../collections/collection.repository';
import { UserRepository } from '../users/users.repository';
import { Helpers } from 'src/common/services/helpers.service';
import { PublicViewerService } from 'src/common/services/public-viewer.service';

const build = (description: string | null) => {
  const collectionRepository = {
    getSeoMetadataBySlug: jest.fn().mockResolvedValue({
      title: 'T',
      description,
      seo_title: null,
      seo_description: null,
      cover: null,
      is_public: true,
    }),
  };
  const helpers = {
    getAsset: jest.fn(async (p: string) => `signed:${p}`),
    cacheRemember: jest.fn(async (_key: string, fn: () => Promise<unknown>) => fn()),
  };
  return new UserCollectionService(
    collectionRepository as unknown as CollectionRepository,
    { findByUsernameCompact: jest.fn().mockResolvedValue({ id: 7, username: 'ana' }) } as unknown as UserRepository,
    helpers as unknown as Helpers,
    {} as unknown as PublicViewerService,
  );
};

describe('UserCollectionService.getSeoMetadata description', () => {
  it('flattens a rich-text description to plain text', async () => {
    const res = await build('<p><strong>Bold</strong> &amp; text</p><ul><li><p>one</p></li></ul>').getSeoMetadata('ana', 's');
    expect(res?.description).toBe('Bold & text one');
  });

  it('a legacy plain-text description only has its whitespace collapsed', async () => {
    const res = await build('First para\n\nSecond <para>').getSeoMetadata('ana', 's');
    expect(res?.description).toBe('First para Second <para>');
  });

  it('an empty description stays null', async () => {
    expect((await build(null).getSeoMetadata('ana', 's'))?.description).toBeNull();
    expect((await build('').getSeoMetadata('ana', 's'))?.description).toBeNull();
    expect((await build('<p><br></p>').getSeoMetadata('ana', 's'))?.description).toBeNull();
  });
});
