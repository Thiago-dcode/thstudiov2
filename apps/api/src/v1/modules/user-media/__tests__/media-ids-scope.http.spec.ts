import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PublicArtistGuard } from 'src/common/guards/public-artist.guard';
import { RequestService } from 'src/common/services/request.service';
import { ModelExistValidator } from 'src/common/validators/model-exist.validtor';
import { ModelExistPipe } from 'src/pipes/model-exist.pipe';
import { MediaController } from '../../media/media.controller';
import { MediaService } from '../../media/media.service';
import { UserFoldersController } from '../../user-folders/user-folders.controller';
import { UserFoldersService } from '../../user-folders/user-folders.service';
import { UserMediaController } from '../media.controller';

const USER_ID = 7;
const PUBLIC_ID = '3f0c7a52-6d0e-4c0e-9a55-0d6f6d1b2a11';

/**
 * `ids` is an owner-list filter only. The public `GET /media` and the folder routes share
 * `IndexMediaRequest` (or their own DTO), so the whitelist pipe must drop it there (AC-5).
 * Real controllers, the app's ValidationPipe options and the `extended` query parser; only the
 * services (and the DB-backed existence checks) are mocked.
 */
describe('ids is only accepted by GET /users/:id/media', () => {
  let app: INestApplication;
  const mediaService = { findAll: vi.fn() };
  const foldersService = { getContents: vi.fn(), getAllFolderMedia: vi.fn() };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [MediaController, UserMediaController, UserFoldersController],
      providers: [
        { provide: MediaService, useValue: mediaService },
        { provide: UserFoldersService, useValue: foldersService },
        { provide: RequestService, useValue: { user: { id: USER_ID } } },
      ],
    })
      .overrideGuard(PublicArtistGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.getHttpAdapter().getInstance().set('query parser', 'extended');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true }));
    vi.spyOn(ModelExistPipe.prototype, 'transform').mockImplementation(async (value: unknown) => value);
    vi.spyOn(ModelExistValidator.prototype, 'validate').mockResolvedValue(true);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    mediaService.findAll.mockReset().mockResolvedValue([]);
    foldersService.getContents.mockReset().mockResolvedValue({});
    foldersService.getAllFolderMedia.mockReset().mockResolvedValue([]);
  });

  const get = (path: string) => request(app.getHttpServer() as never).get(path);

  it('AC-5: the public GET /media drops ids and keeps its forced visibility', async () => {
    await get('/media?ids[]=5&ids[]=9').expect(200);

    expect(mediaService.findAll).toHaveBeenCalledTimes(1);
    const [filters] = mediaService.findAll.mock.calls[0] as [Record<string, unknown>];
    expect(filters).not.toHaveProperty('ids');
    expect(filters).toMatchObject({ blocked: false, is_active: true, completed: true });
  });

  it('AC-5: the public GET /media ignores even invalid ids (no 400)', async () => {
    const tooMany = Array.from({ length: 60 }, (_, i) => `ids[]=${i + 1}`).join('&');
    await get(`/media?${tooMany}`).expect(200);
    await get('/media?ids=x').expect(200);

    for (const [filters] of mediaService.findAll.mock.calls as [Record<string, unknown>][]) {
      expect(filters).not.toHaveProperty('ids');
    }
  });

  it.each([
    ['root-folder', `/users/${USER_ID}/root-folder?ids[]=5`],
    ['one folder', `/users/${USER_ID}/folders/${PUBLIC_ID}?ids[]=5`],
  ])('AC-5: the %s route drops ids', async (_label: string, path: string) => {
    await get(path).expect(200);

    expect(foldersService.getContents).toHaveBeenCalledTimes(1);
    const query = foldersService.getContents.mock.calls[0][2] as Record<string, unknown>;
    expect(query).not.toHaveProperty('ids');
  });

  it('AC-5: the folder media route drops ids', async () => {
    await get(`/users/${USER_ID}/folders/${PUBLIC_ID}/media?ids[]=5`).expect(200);

    expect(foldersService.getAllFolderMedia).toHaveBeenCalledTimes(1);
    const query = foldersService.getAllFolderMedia.mock.calls[0][2] as Record<string, unknown>;
    expect(query).not.toHaveProperty('ids');
  });

  it('AC-2: an owner list whose ids are all foreign answers 200 with an empty list', async () => {
    // The repository's owner clause leaves foreign ids out, so the service returns nothing.
    const response = await get(`/users/${USER_ID}/media?ids[]=900`).expect(200);

    expect(mediaService.findAll).toHaveBeenCalledWith(expect.objectContaining({ user_id: USER_ID, ids: [900] }));
    expect(response.body).toEqual([]);
  });

  it('AC-4: 51 ids is the app validation error with a message naming the limit', async () => {
    const tooMany = Array.from({ length: 51 }, (_, i) => `ids[]=${i + 1}`).join('&');
    const response = await get(`/users/${USER_ID}/media?${tooMany}`);

    // The plan says 422, but the app's global ValidationPipe answers every DTO error with 400
    // (see build-api.md); the contract is "the app's validation error status".
    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body)).toMatch(/at most 50/);
    expect(mediaService.findAll).not.toHaveBeenCalled();
  });

  it('AC-4: a negative id is rejected without querying', async () => {
    await get(`/users/${USER_ID}/media?ids[]=-3`).expect(400);

    expect(mediaService.findAll).not.toHaveBeenCalled();
  });

  it('AC-4: a 51-id comma string is rejected too', async () => {
    const csv = Array.from({ length: 51 }, (_, i) => i + 1).join(',');
    await get(`/users/${USER_ID}/media?ids=${csv}`).expect(400);

    expect(mediaService.findAll).not.toHaveBeenCalled();
  });

  it('AC-4: 51 index-keyed ids (qs object form past arrayLimit) are rejected too', async () => {
    const indexed = Array.from({ length: 51 }, (_, i) => `ids[${i}]=${i + 1}`).join('&');
    await get(`/users/${USER_ID}/media?${indexed}`).expect(400);

    expect(mediaService.findAll).not.toHaveBeenCalled();
  });
});
