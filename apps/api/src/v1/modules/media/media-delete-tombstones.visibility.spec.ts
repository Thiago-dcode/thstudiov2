import { MediaRepository as DatabaseMediaRepository } from '@repo/database/repositories/media';
import { CollectionRepository } from '../collections/collection.repository';
import { PortfolioRepository } from '../portfolios/portfolio.repository';
import { UserExtraDataProcessor } from '../user-extra-data/user-extra-data.processor';
import { JOB_COMPUTE_USER_METRICS } from '@repo/common-lib/constants/queues';
import { logService } from '@repo/backend-lib/config/logging';
import { RequestService } from 'src/common/services/request.service';
import { MediaRepository } from './media.repository';
import { MediaService } from './media.service';

const mockRaw = jest.fn();
const mockTable = jest.fn();
jest.mock('@repo/database/facades', () => ({
  Query: {
    raw: (...args: unknown[]) => mockRaw(...args),
    table: (...args: unknown[]) => mockTable(...args),
  },
}));

const tombstoneFilter = ['media.requested_to_delete_at', 'IS', null];

const queryDouble = () => {
  const wheres: unknown[][] = [];
  const query: Record<string, jest.Mock> = {};
  query.where = jest.fn((...args: unknown[]) => {
    wheres.push(args);
    return query;
  });
  query.whereGroup = jest.fn(() => query);
  query.whereIn = jest.fn(() => query);
  query.groupBy = jest.fn(() => query);
  query.rawSelect = jest.fn(() => query);
  query.select = jest.fn(() => query);
  query.join = jest.fn(() => query);
  query.orderBy = jest.fn(() => query);
  query.softDeletes = jest.fn(() => query);
  query.get = jest.fn().mockResolvedValue([]);
  query.first = jest.fn().mockResolvedValue(null);
  query.insertAndGet = jest.fn().mockResolvedValue(null);
  query.update = jest.fn().mockResolvedValue({ rowCount: 0 });
  query.count = jest.fn().mockResolvedValue(0);
  return { query, wheres };
};

describe('tombstone visibility contracts', () => {
  beforeEach(() => {
    mockRaw.mockReset().mockResolvedValue({ rows: [] });
    mockTable.mockReset();
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['owner root', { user_id: 7, folder_id: 1, with_unfiled: true }],
    ['owner folder', { user_id: 7, folder_id: 11 }],
    ['active', { user_id: 7, is_active: true }],
    ['inactive', { user_id: 7, is_active: false }],
    ['blocked', { user_id: 7, blocked: true }],
    ['processing', { user_id: 7, completed: false }],
  ])('AC-7: %s owner-media list always excludes tombstones', (_variant, filters) => {
    const { query, wheres } = queryDouble();
    const repository = new MediaRepository({ pagination: null } as unknown as RequestService);

    repository.applyWhereFilters(filters as never, query as never, true);

    expect(wheres).toContainEqual(tombstoneFilter);
  });

  it('AC-7: recursive folder media counts use the same tombstone exclusion', async () => {
    mockRaw.mockResolvedValue({ rows: [{ id: 11, root_id: 11 }] });
    const { query, wheres } = queryDouble();
    const repository = new MediaRepository({ pagination: null } as unknown as RequestService);
    jest.spyOn(repository as never, 'query').mockReturnValue(query as never);

    await repository.countByFolders(7, [11], { completed: false } as never);

    expect(wheres).toContainEqual(['user_id', 7]);
    expect(wheres).toContainEqual(tombstoneFilter);
  });

  it('AC-8: shared public and indexable predicates both exclude requested deletions', () => {
    expect(DatabaseMediaRepository.PUBLIC_MEDIA_PREDICATE).toContain('requested_to_delete_at IS NULL');
    expect(DatabaseMediaRepository.INDEXABLE_MEDIA_PREDICATE).toContain(
      DatabaseMediaRepository.PUBLIC_MEDIA_PREDICATE,
    );
  });

  it('AC-8: cached public metadata for a tombstone returns null before signing its thumbnail as og_image', async () => {
    const getAsset = jest.fn().mockImplementation(async (path: string) => `signed:${path}`);
    const cachedMetadata = {
      title: 'Media title',
      description: 'Media description',
      seo_title: 'SEO title',
      seo_description: 'SEO description',
      thumbnail_path: 'private/media-thumb.webp',
      canonical_path: '/artist/media-id',
      noindex: false,
    };
    const helpers = {
      cacheRemember: jest.fn().mockResolvedValue(cachedMetadata),
      getAsset,
      deleteCached: jest.fn(),
    };
    const repository = {
      getSeoMetadataByPublicId: jest.fn(),
      isTombstonedByPublicId: jest.fn().mockResolvedValue(true),
    };
    const logger = {
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
      success: jest.fn(),
      critical: jest.fn(),
    };
    const service = new MediaService(
      repository as never,
      {} as never,
      { log: () => logger } as never,
      {} as never,
      helpers as never,
      { emit: jest.fn() } as never,
      {} as never,
      {} as never,
    );

    await expect(service.getSeoMetadata('media-id')).resolves.toBeNull();

    expect(helpers.cacheRemember).toHaveBeenCalledTimes(1);
    expect(repository.isTombstonedByPublicId).toHaveBeenCalledWith('media-id');
    expect(repository.getSeoMetadataByPublicId).not.toHaveBeenCalled(); // Simulated cache hit.
    expect(getAsset).not.toHaveBeenCalled();
    expect(JSON.stringify(cachedMetadata)).toContain('private/media-thumb.webp');
  });

  it('AC-10: internal single-media reads and metadata reservations are restricted to live rows', async () => {
    const readDouble = queryDouble();
    const readRepository = new DatabaseMediaRepository();
    jest.spyOn(readRepository as never, 'query').mockReturnValue(readDouble.query as never);

    await expect(readRepository.findOneByColumn('id', 61)).resolves.toBeNull();
    expect(readDouble.wheres).toContainEqual(['media.requested_to_delete_at', 'IS', null]);

    const reserveDouble = queryDouble();
    reserveDouble.query.update.mockResolvedValue({ rowCount: 0 });
    const reserveRepository = new MediaRepository({ pagination: null } as unknown as RequestService);
    jest.spyOn(reserveRepository as never, 'query').mockReturnValue(reserveDouble.query as never);

    await expect(reserveRepository.reserveMetadataGeneration(61)).resolves.toBe(false);
    expect(reserveDouble.wheres).toContainEqual(['requested_to_delete_at', 'IS', null]);
  });

  it('AC-9: collection and portfolio public media joins omit tombstoned media', async () => {
    const collectionDouble = queryDouble();
    const collection = new CollectionRepository({ pagination: null, language: 'EN' } as unknown as RequestService);
    jest.spyOn(collection as never, 'query').mockReturnValue(collectionDouble.query as never);

    await expect(collection.getBySlug('collection', 7)).resolves.toBeNull();
    expect(collectionDouble.wheres).toContainEqual(['media.requested_to_delete_at', 'IS', null]);
    expect(CollectionRepository.LISTED_COLLECTION_PREDICATE).toContain('lc_m.requested_to_delete_at IS NULL');

    const portfolioDouble = queryDouble();
    const portfolio = new PortfolioRepository({ pagination: null, language: 'EN' } as unknown as RequestService);
    jest.spyOn(portfolio as never, 'query').mockReturnValue(portfolioDouble.query as never);

    await expect(portfolio.getBySlug('portfolio', 7)).resolves.toBeNull();
    expect(portfolioDouble.wheres).toContainEqual(['media.requested_to_delete_at', 'IS', null]);
  });

  it('AC-9: collection share images and collection/portfolio sitemap image paths exclude tombstones', async () => {
    const collection = new CollectionRepository({ pagination: null, language: 'EN' } as unknown as RequestService);
    const portfolio = new PortfolioRepository({ pagination: null, language: 'EN' } as unknown as RequestService);

    await collection.getSeoMetadataBySlug('collection', 7);
    await collection.getSitemapCollections(20, 0, 5);
    await portfolio.getSitemapPortfolios(20, 0, 5);

    const sql = mockRaw.mock.calls.map(([query]) => String(query)).join('\n');
    expect(sql).toMatch(/cm\.collection_id = c\.id AND m\.thumbnail IS NOT NULL\s+AND m\.requested_to_delete_at IS NULL/);
    expect(sql).toMatch(/cm\.collection_id = c\.id\s+AND m\.thumbnail IS NOT NULL AND m\.requested_to_delete_at IS NULL/);
    expect(sql).toMatch(/pm\.portfolio_id = p\.id\s+AND m\.thumbnail IS NOT NULL AND m\.requested_to_delete_at IS NULL/);
  });

  it('AC-9: saving collection and portfolio media relations cannot attach a tombstoned id', async () => {
    mockRaw.mockResolvedValue({ rows: [] });
    const collectionBuilder = queryDouble();
    collectionBuilder.query.insertAndGet.mockResolvedValue({ id: 41, user_id: 7, title: 'Collection' });
    const collection = new CollectionRepository({ pagination: null } as unknown as RequestService);
    jest.spyOn(collection as never, 'query').mockReturnValue(collectionBuilder.query as never);
    await collection.create({
      user_id: 7,
      title: 'Collection',
      slug: 'collection',
      media: [{ id: 91, position: 0 }],
    } as never);

    const portfolioBuilder = queryDouble();
    portfolioBuilder.query.insertAndGet.mockResolvedValue({ id: 42 });
    portfolioBuilder.query.first.mockResolvedValue({
      id: 42,
      user_id: 7,
      u_id: 7,
      slug: 'portfolio',
      username: 'owner',
      media: [],
    });
    const portfolio = new PortfolioRepository({ pagination: null } as unknown as RequestService);
    jest.spyOn(portfolio as never, 'query').mockReturnValue(portfolioBuilder.query as never);
    await portfolio.create({
      user_id: 7,
      slug: 'portfolio',
      title: 'Portfolio',
      media: [{ id: 91, position: 0 }],
    } as never);

    const insertStatements = mockRaw.mock.calls
      .map(([query]) => String(query))
      .filter((query) => query.includes('INSERT INTO'));
    expect(insertStatements).toHaveLength(2);
    for (const statement of insertStatements) {
      expect(statement).toMatch(/INNER JOIN media m ON m\.id = v\.media_id\s+WHERE m\.requested_to_delete_at IS NULL/);
    }
  });

  it('AC-16: metrics count only live media but retain tombstone bytes in storage_used_mb', async () => {
    const calls: { table: string; wheres: unknown[][]; selected: unknown }[] = [];
    mockTable.mockImplementation((table: string) => {
      const call = { table, wheres: [] as unknown[][], selected: undefined as unknown };
      calls.push(call);
      const builder: Record<string, jest.Mock> = {};
      builder.select = jest.fn((columns: unknown) => { call.selected = columns; return builder; });
      builder.where = jest.fn((...args: unknown[]) => { call.wheres.push(args); return builder; });
      builder.whereIn = jest.fn(() => builder);
      builder.softDeletes = jest.fn(() => builder);
      builder.orderBy = jest.fn(() => builder);
      builder.get = jest.fn(async () => {
        if (table === 'media' && call.selected) {
          return [
            { id: 1, bytes: 1024 * 1024, thumbnail_bytes: 0, previews_bytes: 0, video_preview_bytes: 0 },
            { id: 2, bytes: 2 * 1024 * 1024, thumbnail_bytes: 0, previews_bytes: 0, video_preview_bytes: 0 },
          ];
        }
        return [];
      });
      builder.count = jest.fn(async () => table === 'media' ? 1 : 0);
      builder.update = jest.fn().mockResolvedValue({ rowCount: 1 });
      return builder;
    });

    const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
    jest.spyOn(logService, 'api').mockReturnValue(logger as never);
    const metrics = jest.fn();
    const processor = new UserExtraDataProcessor(
      {
        findOrCreateByUserId: jest.fn().mockResolvedValue({
          user_id: 7,
          last_ai_credits_reset: new Date(0),
          ban_start: new Date(0),
        }),
        updateByUserId: metrics,
      } as never,
      { del: jest.fn().mockResolvedValue(undefined) } as never,
    );

    const result = await processor.process({
      name: JOB_COMPUTE_USER_METRICS,
      data: { userId: 7 },
    } as never);

    expect(result).toMatchObject({ media_count: 1, storage_used_mb: 3 });
    expect(metrics).toHaveBeenCalledWith(7, expect.objectContaining({ media_count: 1, storage_used_mb: 3 }));
    const mediaCount = calls.find((call) => call.table === 'media' && call.wheres.some((where) => where[0] === 'requested_to_delete_at'));
    const physicalRead = calls.find((call) => call.table === 'media' && Array.isArray(call.selected));
    expect(mediaCount?.wheres).toContainEqual(['requested_to_delete_at', 'IS', null]);
    expect(physicalRead?.selected).toEqual(expect.arrayContaining(['bytes', 'thumbnail_bytes']));
    expect(physicalRead?.wheres).not.toContainEqual(['requested_to_delete_at', 'IS', null]);
  });
});
