import { BadRequestException, INestApplication, NotFoundException, ParseIntPipe, ParseUUIDPipe, RequestMethod, UnauthorizedException, type Provider } from '@nestjs/common';
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import request from 'supertest';
import { RequestService } from 'src/common/services/request.service';
import { IsUserIdOwnerPipe } from 'src/pipes/is-user-id-owner.pipe';
import { ModelExistPipe } from 'src/pipes/model-exist.pipe';
import { IndexUserFolderMediaRequest } from './requests/index-user-folder-media.request';
import { UserFoldersController } from './user-folders.controller';
import { UserFoldersModule } from './user-folders.module';
import { UserFoldersService } from './user-folders.service';

const USER_ID = 7;
const OTHER_USER_ID = 8;
const FOLDER_ID = 42;
const PUBLIC_ID = '3f0c7a52-6d0e-4c0e-9a55-0d6f6d1b2a11';
const FOLDER = { id: FOLDER_ID, user_id: USER_ID, public_id: PUBLIC_ID };
const PAGE = [{ id: 901, user_id: USER_ID, folder_id: FOLDER_ID }];
const PARENTS = [{
  id: 1,
  public_id: 'root-folder',
  name: 'root',
  description: null,
  color: null,
  is_root: true,
  user_id: USER_ID,
  folder_id: null,
  depth: 0,
}];
const NON_OWNER_CALLERS: { callerId: number | null }[] = [{ callerId: null }, { callerId: OTHER_USER_ID }];

const makeService = (userId: number | null = USER_ID) => {
  const repository = {
    getOwned: jest.fn().mockResolvedValue(FOLDER),
    getSubtreeIds: jest.fn().mockResolvedValue([FOLDER_ID, 50, 51]),
    getContents: jest.fn().mockResolvedValue({ ...FOLDER, is_root: false, children: [] }),
    getParents: jest.fn().mockResolvedValue(PARENTS),
  };
  const mediaService = { findAll: jest.fn().mockResolvedValue(PAGE) };
  const mediaRepository = { countByFolders: jest.fn().mockResolvedValue(new Map()) };
  const logger = { info: jest.fn(), success: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const requestService = {
    user: userId === null ? null : { id: userId },
    log: jest.fn(() => logger),
  };
  const service = new UserFoldersService(
    repository as never,
    mediaService as never,
    mediaRepository as never,
    requestService as never,
  );
  return { service, repository, mediaService, mediaRepository, requestService };
};

const query = (params: object = {}) => plainToInstance(IndexUserFolderMediaRequest, params);

describe('GET users/:id/folders/:public_id/media', () => {
  it('AC-1/AC-2: routes by the owner id and v4 public folder id', () => {
    const handler = UserFoldersController.prototype.getAllFolderMedia;

    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(':id/folders/:public_id/media');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.GET);

    const routeArgs = Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      UserFoldersController,
      'getAllFolderMedia',
    ) as Record<string, { pipes: unknown[] }>;
    const ownerIdPipes = routeArgs['5:0'].pipes;
    const folderIdPipes = routeArgs['5:1'].pipes;
    expect(ownerIdPipes[0]).toBe(ParseIntPipe);
    expect(ownerIdPipes[1]).toBeInstanceOf(ModelExistPipe);
    expect(ownerIdPipes[2]).toBe(IsUserIdOwnerPipe);
    expect(folderIdPipes[0]).toBeInstanceOf(ParseUUIDPipe);
  });

  it.each(NON_OWNER_CALLERS)(
    'AC-1: rejects anonymous or non-owner service calls before folder lookup (%s)',
    async ({ callerId }: { callerId: number | null }) => {
      const { service, repository, mediaService } = makeService(callerId);

      await expect(service.getAllFolderMedia(USER_ID, PUBLIC_ID, query())).rejects.toBeInstanceOf(UnauthorizedException);

      expect(repository.getOwned).not.toHaveBeenCalled();
      expect(repository.getSubtreeIds).not.toHaveBeenCalled();
      expect(mediaService.findAll).not.toHaveBeenCalled();
    },
  );

  it('AC-1: the route owner pipe rejects anonymous and other-user callers before its handler can run', async () => {
    const anonymousPipe = new IsUserIdOwnerPipe({ user: null } as never);
    const foreignPipe = new IsUserIdOwnerPipe({ user: { id: OTHER_USER_ID } } as never);

    await expect(anonymousPipe.transform(USER_ID)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(foreignPipe.transform(USER_ID)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('returns parents in the full folder-record shape, including depth', async () => {
    const { service } = makeService();

    const result = await service.getContents(USER_ID, { public_id: PUBLIC_ID }, {} as never);

    expect(result.parents).toEqual(PARENTS);
    expect(result.parents[0]).toEqual(expect.objectContaining({
      id: 1,
      public_id: 'root-folder',
      user_id: USER_ID,
      depth: 0,
    }));
    expect(result).not.toHaveProperty('breadcrumb');
  });

  it('AC-2: rejects malformed user ids and non-v4 folder UUIDs through the route pipes', async () => {
    await expect(new ParseIntPipe().transform('not-an-id')).rejects.toBeInstanceOf(BadRequestException);

    const folderIdPipe = new ParseUUIDPipe({ version: '4' });
    await expect(folderIdPipe.transform('not-a-uuid')).rejects.toBeInstanceOf(BadRequestException);
    await expect(folderIdPipe.transform('a8098c1a-f86e-11da-bd1a-00112444be1e')).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([PUBLIC_ID, PUBLIC_ID.toUpperCase()])('AC-8: returns the same ordered media in one read for UUID %s', async (publicId: string) => {
    const { service, repository, mediaService } = makeService();
    repository.getOwned.mockImplementation(async (owner: number, by: { public_id: string }) =>
      owner === FOLDER.user_id && by.public_id === FOLDER.public_id ? FOLDER : null);
    mediaService.findAll.mockResolvedValue([{ id: 902 }, { id: 901 }]);

    const media = await service.getAllFolderMedia(USER_ID, publicId, query({ limit: '45' }));

    expect(media.map(({ id }) => id)).toEqual([902, 901]);
    expect(repository.getOwned.mock.calls).toEqual([[USER_ID, { public_id: PUBLIC_ID }]]);
    expect(mediaService.findAll).toHaveBeenCalledTimes(1);
  });

  it('AC-2: maps a missing or foreign owner-scoped folder lookup to the same 404 without querying media', async () => {
    const { service, repository, mediaService } = makeService();
    repository.getOwned.mockResolvedValue(null);

    let error: unknown;
    try {
      await service.getAllFolderMedia(USER_ID, PUBLIC_ID, query());
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).getStatus()).toBe(404);
    expect((error as NotFoundException).message).toBe('Folder not found');

    expect(repository.getOwned).toHaveBeenCalledWith(USER_ID, { public_id: PUBLIC_ID });
    expect(repository.getSubtreeIds).not.toHaveBeenCalled();
    expect(mediaService.findAll).not.toHaveBeenCalled();
  });

  it('AC-4/AC-6: returns media with active filters and scopes pagination, owner, folder and visibility', async () => {
    const { service, repository, mediaService } = makeService();
    const request = query({
      paginated: '1',
      page: '2',
      per_page: '5',
      includeChildren: 'false',
      search: 'sunset & skies',
      shape: 'LANDSCAPE',
      media_type: 'IMAGE',
    });

    await expect(service.getAllFolderMedia(USER_ID, PUBLIC_ID, request)).resolves.toBe(PAGE);

    expect(repository.getOwned).toHaveBeenCalledWith(USER_ID, { public_id: PUBLIC_ID });
    expect(repository.getSubtreeIds).not.toHaveBeenCalled();
    expect(mediaService.findAll).toHaveBeenCalledWith({
      paginated: true,
      page: 2,
      per_page: 5,
      search: 'sunset & skies',
      shape: 'LANDSCAPE',
      media_type: 'IMAGE',
      user_id: USER_ID,
      folder_id: [FOLDER_ID],
      blocked: false,
      completed: true,
      is_active: true,
    }, { maxRows: undefined });
  });

  it('bounds the owner-scoped full recursive subtree without fetching counts or folder contents', async () => {
    const { service, repository, mediaService, mediaRepository } = makeService();

    await service.getAllFolderMedia(USER_ID, PUBLIC_ID, query({ includeChildren: 'true', limit: '125' }));

    expect(repository.getContents).not.toHaveBeenCalled();
    expect(mediaRepository.countByFolders).not.toHaveBeenCalled();
    expect(repository.getSubtreeIds).toHaveBeenCalledWith(USER_ID, FOLDER_ID);
    expect(mediaService.findAll).toHaveBeenCalledWith(expect.objectContaining({
      paginated: false,
      user_id: USER_ID,
      folder_id: [FOLDER_ID, 50, 51],
      blocked: false,
      completed: true,
      is_active: true,
    }), { maxRows: 125 });
  });

  it('answers 404 without reading media when the owned source disappears before traversal', async () => {
    const { service, repository, mediaService } = makeService();
    repository.getSubtreeIds.mockResolvedValueOnce([]);
    await expect(service.getAllFolderMedia(USER_ID, PUBLIC_ID, query({ includeChildren: '1', limit: '45' })))
      .rejects.toBeInstanceOf(NotFoundException);
    expect(mediaService.findAll).not.toHaveBeenCalled();
  });

  it('service ignores ownership and visibility overrides while forwarding the allowed active filters', async () => {
    const { service, mediaService, repository } = makeService();
    const request = query({
      limit: '45',
      search: 'céu & sol #1 + Lua',
      shape: 'PORTRAIT',
      media_type: 'VIDEO',
      user_id: String(OTHER_USER_ID),
      folder_id: '999',
      blocked: 'true',
      completed: 'false',
      is_active: 'false',
      with_unfiled: 'true',
      compact: 'false',
      with_usage_counts: 'true',
      with_categories: 'true',
    });

    await service.getAllFolderMedia(USER_ID, PUBLIC_ID, request);

    expect(repository.getSubtreeIds).not.toHaveBeenCalled();
    expect(mediaService.findAll).toHaveBeenCalledWith({
      paginated: false,
      page: undefined,
      per_page: 15,
      search: 'céu & sol #1 + Lua',
      shape: 'PORTRAIT',
      media_type: 'VIDEO',
      user_id: USER_ID,
      folder_id: [FOLDER_ID],
      blocked: false,
      completed: true,
      is_active: true,
    }, { maxRows: 45 });
  });
});

describe('strict folder-media owner pipe in the Nest route', () => {
  let app: INestApplication;
  const getFolderMedia = jest.fn();
  const admin = { id: OTHER_USER_ID, role: { name: 'ADMIN' } };

  beforeAll(async () => {
    const featureProviders = Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      UserFoldersModule,
    ) as Provider[];
    const ownerPipeProvider = featureProviders.find((provider) => provider === IsUserIdOwnerPipe);
    expect(ownerPipeProvider).toBe(IsUserIdOwnerPipe);

    const moduleRef = await Test.createTestingModule({
      controllers: [UserFoldersController],
      providers: [
        ownerPipeProvider as Provider,
        { provide: RequestService, useValue: { user: admin } },
        { provide: UserFoldersService, useValue: { getAllFolderMedia: getFolderMedia } },
      ],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    jest.spyOn(ModelExistPipe.prototype, 'transform').mockImplementation(async (value: unknown) => value);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    jest.restoreAllMocks();
  });

  beforeEach(() => getFolderMedia.mockReset());

  it('AC-1: resolves the registered strict pipe and rejects ADMIN targeting another user before service', async () => {
    await request(app.getHttpServer() as never)
      .get(`/users/${USER_ID}/folders/${PUBLIC_ID}/media`)
      .expect(401);

    expect(getFolderMedia).not.toHaveBeenCalled();
  });
});
