import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { MAX_MEDIA_IDS_FILTER } from '@repo/common-lib/constants/limits';
import request from 'supertest';
import { RequestService } from 'src/common/services/request.service';
import { ModelExistValidator } from 'src/common/validators/model-exist.validtor';
import { IsUserAuthPipe } from 'src/pipes/is-user-auth.pipe';
import { ModelExistPipe } from 'src/pipes/model-exist.pipe';
import { MediaService } from '../media/media.service';
import { UserMediaController } from './media.controller';

const USER_ID = 7;
const OTHER_USER_ID = 8;

/** The real controller, owner pipe, global ValidationPipe options and `extended` query parser. */
describe('GET /users/:id/media — ids', () => {
  let app: INestApplication;
  const findAll = jest.fn();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [UserMediaController],
      providers: [
        IsUserAuthPipe,
        { provide: RequestService, useValue: { user: { id: USER_ID } } },
        { provide: MediaService, useValue: { findAll } },
      ],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false });
    app.getHttpAdapter().getInstance().set('query parser', 'extended');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true }));
    // Both existence checks read the database; the users exist here.
    jest.spyOn(ModelExistPipe.prototype, 'transform').mockImplementation(async (value: unknown) => value);
    jest.spyOn(ModelExistValidator.prototype, 'validate').mockResolvedValue(true);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    findAll.mockReset();
    findAll.mockResolvedValue([]);
  });

  const get = (path: string) => request(app.getHttpServer() as never).get(path);
  const idsQuery = (count: number) =>
    Array.from({ length: count }, (_, i) => `ids[]=${i + 1}`).join('&');

  it('AC-1/AC-2: passes the ids with the path owner and the owner-only extras', async () => {
    await get(`/users/${USER_ID}/media?ids[]=5&ids[]=9`).expect(200);

    expect(findAll).toHaveBeenCalledTimes(1);
    expect(findAll).toHaveBeenCalledWith(expect.objectContaining({
      user_id: USER_ID,
      ids: [5, 9],
      with_categories: true,
      with_usage_counts: true,
    }));
  });

  it('AC-1: accepts a comma string', async () => {
    await get(`/users/${USER_ID}/media?ids=5,9`).expect(200);

    expect(findAll).toHaveBeenCalledWith(expect.objectContaining({ user_id: USER_ID, ids: [5, 9] }));
  });

  it(`AC-1: accepts ${MAX_MEDIA_IDS_FILTER} ids through the query parser`, async () => {
    await get(`/users/${USER_ID}/media?${idsQuery(MAX_MEDIA_IDS_FILTER)}`).expect(200);

    expect(findAll.mock.calls[0][0].ids).toHaveLength(MAX_MEDIA_IDS_FILTER);
  });

  it('AC-2: the path owner wins over a user_id in the query', async () => {
    await get(`/users/${USER_ID}/media?user_id=${OTHER_USER_ID}&ids[]=9`).expect(200);

    expect(findAll).toHaveBeenCalledWith(expect.objectContaining({ user_id: USER_ID, ids: [9] }));
  });

  it('AC-3: rejects another user\'s list before the service runs', async () => {
    await get(`/users/${OTHER_USER_ID}/media?ids[]=9`).expect(401);

    expect(findAll).not.toHaveBeenCalled();
  });

  it.each([
    ['too many ids', idsQuery(MAX_MEDIA_IDS_FILTER + 1)],
    ['a non-number', 'ids[]=x'],
    ['zero', 'ids[]=0'],
  ])('AC-4: rejects %s without querying', async (_label, query) => {
    const response = await get(`/users/${USER_ID}/media?${query}`).expect(400);

    expect(JSON.stringify(response.body)).toContain('ids');
    expect(findAll).not.toHaveBeenCalled();
  });

  it('AC-5: without ids, nothing id-related reaches the service', async () => {
    await get(`/users/${USER_ID}/media`).expect(200);

    expect(findAll.mock.calls[0][0].ids).toBeUndefined();
  });
});
