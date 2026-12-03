import { INestApplication, ValidationPipe } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import { StorageService } from '@repo/backend-lib/services/storage-service';
import request from 'supertest';
import { PublicArtistGuard } from 'src/common/guards/public-artist.guard';
import { Helpers } from 'src/common/services/helpers.service';
import { RequestService } from 'src/common/services/request.service';
import { TempUploadService } from 'src/common/services/temp-upload.service';
import { consoleLogger } from 'src/common/testing/console-logger';
import { LocationService } from '../locations/location.service';
import { UserService } from '../users/users.service';
import { MediaController } from './media.controller';
import { MediaRepository } from './media.repository';
import { MediaService } from './media.service';

const repository = {
  findManyByIds: jest.fn(),
  findManyByIdsWithCategories: jest.fn(),
  selectableCategoryIds: jest.fn(),
  updateFieldsByIds: jest.fn(),
  attach: jest.fn(),
};

/** The real controller, service and global ValidationPipe options; only the boundaries are mocked. */
describe('PATCH /media/batch', () => {
  let app: INestApplication;

  beforeAll(async () => {
    for (const method of ['log', 'warn', 'error', 'debug'] as const) jest.spyOn(console, method).mockImplementation(() => undefined);
    const moduleRef = await Test.createTestingModule({
      controllers: [MediaController],
      providers: [
        MediaService,
        { provide: MediaRepository, useValue: repository },
        { provide: UserService, useValue: {} },
        { provide: RequestService, useValue: { user: { id: 7 }, log: () => consoleLogger({ defaultOptions: { channel: 'media' } }) } },
        { provide: StorageService, useValue: {} },
        { provide: Helpers, useValue: { getAsset: async (path: string) => path, deleteCached: async () => undefined } },
        { provide: EventEmitter2, useValue: { emit: jest.fn() } },
        { provide: LocationService, useValue: { resolve: jest.fn().mockResolvedValue({ id: 55 }) } },
        { provide: TempUploadService, useValue: {} },
      ],
    })
      .overrideGuard(PublicArtistGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    for (const fn of Object.values(repository)) fn.mockReset();
    repository.findManyByIds.mockImplementation(async (ids: number[]) =>
      ids.map((id) => ({ id, user_id: 7, public_id: `pub-${id}`, blocked_at: null })),
    );
    repository.findManyByIdsWithCategories.mockImplementation(async (ids: number[]) => ids.map((id) => ({ id, categories: [] })));
  });

  const patch = (path: string, body: object) => request(app.getHttpServer()).patch(path).send(body);

  const expectNoWrite = () => {
    expect(repository.updateFieldsByIds).not.toHaveBeenCalled();
    expect(repository.attach).not.toHaveBeenCalled();
  };

  it('AC-1: is routed to the batch handler (not :id) and trims the title', async () => {
    const response = await patch('/media/batch', { media: [2, 1], update: { title: '  Dusk ' } }).expect(200);

    expect(response.body.map((media: { id: number }) => media.id)).toEqual([2, 1]);
    expect(repository.updateFieldsByIds).toHaveBeenCalledWith([2, 1], 7, { title: 'Dusk' });
    expect(repository.attach).not.toHaveBeenCalled();
  });

  it('AC-4: location null passes validation and clears the column', async () => {
    await patch('/media/batch', { media: [1], update: { location: null } }).expect(200);

    expect(repository.updateFieldsByIds).toHaveBeenCalledWith([1], 7, { location_id: null });
  });

  it.each([
    ['a null title', { media: [1], update: { title: null } }],
    ['a numeric title', { media: [1], update: { title: 4 } }],
    ['a 256 char title', { media: [1], update: { title: 'a'.repeat(256) } }],
    ['null category_ids', { media: [1], update: { category_ids: null } }],
    ['duplicate category_ids', { media: [1], update: { category_ids: [2, 2] } }],
    ['null is_active', { media: [1], update: { is_active: null } }],
    ['a string is_active', { media: [1], update: { is_active: 'false' } }],
    ['a missing update', { media: [1] }],
    ['an empty update', { media: [1], update: {} }],
    ['only unknown keys in update', { media: [1], update: { description: 'x' } }],
    ['empty media', { media: [], update: { is_active: true } }],
    ['101 media', { media: Array.from({ length: 101 }, (_, i) => i + 1), update: { is_active: true } }],
  ])('AC-2/AC-5/AC-6: %s is a 400 with nothing written', async (_label, body) => {
    await patch('/media/batch', body).expect(400);
    expectNoWrite();
  });

  it('AC-1: keys outside the contract are stripped, never written', async () => {
    await patch('/media/batch', { media: [1], update: { is_active: true, user_id: 99, blocked_at: null } }).expect(200);

    expect(repository.updateFieldsByIds).toHaveBeenCalledWith([1], 7, { is_active: true });
  });

  it.each(['/media/locations', '/media/categories'])('AC-8: PATCH %s is gone and falls through to :id (400)', async (path) => {
    const response = await patch(path, {}).expect(400);

    expect(response.body.message).toContain('numeric string is expected');
    expectNoWrite();
  });
});
