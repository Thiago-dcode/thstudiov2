import 'reflect-metadata';
import { NotFoundException, ParseIntPipe, RequestMethod } from '@nestjs/common';
import {
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Query } from '@repo/database/facades';
import { IS_PUBLIC_KEY } from 'src/common/decorators/public.decorator';
import { NeighboursRequest } from 'src/common/requests/neighbours.request';
import { PUBLIC_READ_THROTTLE } from 'src/common/utils/constants';
import { JournalsController } from '../journals.controller';
import { CreateJournalRequest } from '../requests/create-journal.request';
import { FindOwnerJournalRequest, IndexJournalRequest } from '../requests/index-journal.request';
import { UpdateJournalRequest } from '../requests/update-journal.request';

vi.mock('@repo/database/facades', () => ({
  Query: {
    table: vi.fn(),
  },
}));

describe('JournalsController (AC-2, AC-3, AC-4, AC-6, AC-7)', () => {
  const proto = JournalsController.prototype;

  it('AC-3/AC-4: GET /journals and GET /journals/:slug are @Public and throttled with PUBLIC_READ_THROTTLE', () => {
    expect(Reflect.getMetadata(PATH_METADATA, JournalsController)).toBe('journals');

    expect(Reflect.getMetadata(METHOD_METADATA, proto.findAll)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.findAll)).toBe(true);
    expect(Reflect.getMetadata('THROTTLER:LIMITshort', proto.findAll)).toBe(
      PUBLIC_READ_THROTTLE.short.limit,
    );
    expect(Reflect.getMetadata('THROTTLER:TTLshort', proto.findAll)).toBe(
      PUBLIC_READ_THROTTLE.short.ttl,
    );

    expect(Reflect.getMetadata(PATH_METADATA, proto.findBySlug)).toBe(':slug');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.findBySlug)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.findBySlug)).toBe(true);
    expect(Reflect.getMetadata('THROTTLER:LIMITshort', proto.findBySlug)).toBe(
      PUBLIC_READ_THROTTLE.short.limit,
    );
  });

  it('AC-2/AC-6/AC-7: POST /, PATCH /:id, DELETE /:id are NOT @Public (global AuthGuard + UserStrikesGuard apply)', () => {
    expect(Reflect.getMetadata(METHOD_METADATA, proto.create)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.create)).toBeFalsy();

    expect(Reflect.getMetadata(PATH_METADATA, proto.update)).toBe(':id');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.update)).toBe(RequestMethod.PATCH);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.update)).toBeFalsy();

    expect(Reflect.getMetadata(PATH_METADATA, proto.delete)).toBe(':id');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.delete)).toBe(RequestMethod.DELETE);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.delete)).toBeFalsy();
  });

  it('AC-6/AC-7: PATCH /:id and DELETE /:id bind :id with ParseIntPipe and IsUserOwnerPipe("journals")', async () => {
    for (const handler of ['update', 'delete'] as const) {
      const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, JournalsController, handler) as Record<
        string,
        { data?: string; pipes?: unknown[] }
      >;
      const idParam = Object.values(args).find((a) => a.data === 'id');
      expect(idParam).toBeDefined();
      expect(idParam!.pipes).toHaveLength(2);
      expect(idParam!.pipes![0]).toBe(ParseIntPipe);

      const OwnerPipeClass = idParam!.pipes![1] as new (req: unknown) => {
        transform: (value: number) => Promise<number>;
      };
      const whereChain = {
        where: vi.fn().mockReturnThis(),
        exists: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false),
      };
      vi.mocked(Query.table).mockReturnValue(whereChain as never);

      const pipe = new OwnerPipeClass({ user: { id: 7 } });
      await expect(pipe.transform(42)).resolves.toBe(42);
      expect(Query.table).toHaveBeenCalledWith('journals');
      expect(whereChain.where).toHaveBeenCalledWith('id', '=', 42);
      expect(whereChain.where).toHaveBeenCalledWith('user_id', '=', 7);

      await expect(pipe.transform(99)).rejects.toBeInstanceOf(NotFoundException);
    }
  });

  it('AC-2/AC-3/AC-4/AC-6/AC-7: delegates all routes cleanly to JournalsService', async () => {
    const service = {
      findAllPublic: vi.fn().mockResolvedValue([]),
      findPublicBySlug: vi.fn().mockResolvedValue({ id: 1 }),
      create: vi.fn().mockResolvedValue({ id: 1 }),
      update: vi.fn().mockResolvedValue({ id: 1 }),
      delete: vi.fn().mockResolvedValue({ deleted: true }),
    };
    const controller = new JournalsController(service as never);

    await controller.findAll({ page: 1 } as never);
    expect(service.findAllPublic).toHaveBeenCalledWith({ page: 1 });

    await controller.findBySlug('hello');
    expect(service.findPublicBySlug).toHaveBeenCalledWith('hello', { withNeighbours: false });

    await controller.create({ title: 'T', content: { type: 'doc', content: [] } } as never);
    expect(service.create).toHaveBeenCalledTimes(1);

    await controller.update(42, { title: 'Updated' } as never);
    expect(service.update).toHaveBeenCalledWith(42, { title: 'Updated' });

    await controller.delete(42);
    expect(service.delete).toHaveBeenCalledWith(42);
  });

  it('AC-2/AC-5: GET /journals/mine and GET /journals/mine/:slug are authenticated and declared BEFORE GET /:slug', () => {
    expect(Reflect.getMetadata(PATH_METADATA, proto.findAllForOwner)).toBe('mine');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.findAllForOwner)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.findAllForOwner)).toBeFalsy();

    expect(Reflect.getMetadata(PATH_METADATA, proto.findOneForOwner)).toBe('mine/:slug');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.findOneForOwner)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.findOneForOwner)).toBeFalsy();

    const methods = Object.getOwnPropertyNames(proto);
    const mineIdx = methods.indexOf('findAllForOwner');
    const mineSlugIdx = methods.indexOf('findOneForOwner');
    const publicSlugIdx = methods.indexOf('findBySlug');
    expect(mineIdx).toBeGreaterThan(-1);
    expect(mineSlugIdx).toBeGreaterThan(-1);
    expect(publicSlugIdx).toBeGreaterThan(-1);
    expect(mineIdx).toBeLessThan(publicSlugIdx);
    expect(mineSlugIdx).toBeLessThan(publicSlugIdx);
  });

  it('AC-2/AC-4/AC-5: delegates owner routes and forwards optional uploaded cover_image file on POST/PATCH', async () => {
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.create)).toHaveLength(1);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto.update)).toHaveLength(1);

    const service = {
      findAllForOwner: vi.fn().mockResolvedValue([]),
      findOneForOwner: vi.fn().mockResolvedValue({ id: 10 }),
      create: vi.fn().mockResolvedValue({ id: 10 }),
      update: vi.fn().mockResolvedValue({ id: 10 }),
    };
    const controller = new JournalsController(service as never);
    const fakeFile = {
      fieldname: 'cover_image',
      originalname: 'cover.png',
      mimetype: 'image/png',
      buffer: Buffer.from('img'),
      size: 3,
    } as Express.Multer.File;

    await controller.findAllForOwner({ page: 1, per_page: 20 } as never);
    expect(service.findAllForOwner).toHaveBeenCalledWith({ page: 1, per_page: 20 });

    await controller.findOneForOwner('my-draft', { is_official: true });
    expect(service.findOneForOwner).toHaveBeenCalledWith('my-draft', { is_official: true });

    const createBody = { title: 'T', content: { type: 'doc', content: [] } } as never;
    await controller.create(createBody, fakeFile);
    expect(service.create).toHaveBeenCalledWith(createBody, fakeFile);

    const updateBody = { title: 'Updated' } as never;
    await controller.update(42, updateBody, fakeFile);
    expect(service.update).toHaveBeenCalledWith(42, updateBody, fakeFile);
  });

  describe('DTO validation (AC-2, AC-6)', () => {
    it('AC-2: CreateJournalRequest accepts valid Tiptap doc and optional cover_image (string or null)', async () => {
      const valid = plainToInstance(CreateJournalRequest, {
        title: '  My Post  ',
        content: { type: 'doc', content: [{ type: 'paragraph' }] },
        cover_image: 'https://cdn.example.com/cover.jpg',
        seo_title: 'SEO Title',
        seo_description: 'SEO Description',
        category_ids: [1, 2],
        is_active: true,
      });
      expect(await validate(valid)).toHaveLength(0);
      expect(valid.title).toBe('My Post');

      const withNullCover = plainToInstance(CreateJournalRequest, {
        title: 'Null Cover',
        content: { type: 'doc', content: [] },
        cover_image: null,
        category_ids: [1],
      });
      expect(await validate(withNullCover)).toHaveLength(0);
    });

    it('AC-2: CreateJournalRequest rejects non-Tiptap content, empty title, and duplicate/invalid category_ids', async () => {
      const badContent = plainToInstance(CreateJournalRequest, {
        title: 'Bad Content',
        content: { type: 'paragraph' },
      });
      const badContentErrors = await validate(badContent);
      expect(badContentErrors.some((e) => e.property === 'content')).toBe(true);

      const arrayContent = plainToInstance(CreateJournalRequest, {
        title: 'Array Content',
        content: [],
      });
      expect((await validate(arrayContent)).some((e) => e.property === 'content')).toBe(true);

      const badCategories = plainToInstance(CreateJournalRequest, {
        title: 'Dup Cats',
        content: { type: 'doc', content: [] },
        category_ids: [1, 1],
      });
      expect((await validate(badCategories)).some((e) => e.property === 'category_ids')).toBe(true);
    });

    it('AC-6: UpdateJournalRequest allows updating cover_image to a string or clearing it with null, and rejects non-string cover_image', async () => {
      const setCover = plainToInstance(UpdateJournalRequest, {
        cover_image: 'https://cdn.example.com/new.jpg',
      });
      expect(await validate(setCover)).toHaveLength(0);

      const clearCover = plainToInstance(UpdateJournalRequest, {
        cover_image: null,
      });
      expect(await validate(clearCover)).toHaveLength(0);

      const badCover = plainToInstance(UpdateJournalRequest, {
        cover_image: 12345,
      });
      expect((await validate(badCover)).some((e) => e.property === 'cover_image')).toBe(true);
    });

    it('AC-4: CreateJournalRequest transforms multipart string fields (content, category_ids, booleans, nullable SEO)', async () => {
      const fromMultipart = plainToInstance(CreateJournalRequest, {
        title: '  Multipart Post  ',
        content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] }),
        category_ids: '[1, 2]',
        is_active: 'true',
        is_official: 'false',
        seo_title: '   ',
        seo_description: '',
      });
      expect(await validate(fromMultipart)).toHaveLength(0);
      expect(fromMultipart.title).toBe('Multipart Post');
      expect(fromMultipart.content).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
      expect(fromMultipart.category_ids).toEqual([1, 2]);
      expect(fromMultipart.is_active).toBe(true);
      expect(fromMultipart.is_official).toBe(false);
      expect(fromMultipart.seo_title).toBeNull();
      expect(fromMultipart.seo_description).toBeNull();

      // Repeated-key category_ids from FormData (string[]) and empty string
      const repeatedCats = plainToInstance(CreateJournalRequest, {
        title: 'Repeated Cats',
        content: JSON.stringify({ type: 'doc', content: [] }),
        category_ids: ['3', '4'],
      });
      expect(await validate(repeatedCats)).toHaveLength(0);
      expect(repeatedCats.category_ids).toEqual([3, 4]);

      // Empty category_ids now fails: a journal needs 1 to 2 categories.
      const emptyCats = plainToInstance(CreateJournalRequest, {
        title: 'Empty Cats',
        content: JSON.stringify({ type: 'doc', content: [] }),
        category_ids: '',
      });
      expect((await validate(emptyCats)).some((e) => e.property === 'category_ids')).toBe(true);
      expect(emptyCats.category_ids).toEqual([]);

      // Invalid JSON string for content fails validation
      const invalidJsonContent = plainToInstance(CreateJournalRequest, {
        title: 'Broken JSON',
        content: '{not-valid-json',
      });
      expect((await validate(invalidJsonContent)).some((e) => e.property === 'content')).toBe(true);

      // SEO max lengths (70 / 160)
      const tooLongSeo = plainToInstance(CreateJournalRequest, {
        title: 'SEO Limits',
        content: { type: 'doc', content: [] },
        seo_title: 'a'.repeat(71),
        seo_description: 'b'.repeat(161),
      });
      const seoErrors = await validate(tooLongSeo);
      expect(seoErrors.some((e) => e.property === 'seo_title')).toBe(true);
      expect(seoErrors.some((e) => e.property === 'seo_description')).toBe(true);
    });

    it('AC-5: UpdateJournalRequest transforms multipart fields including remove_cover_image and empty category_ids', async () => {
      const fromMultipart = plainToInstance(UpdateJournalRequest, {
        title: '  Updated Multipart  ',
        content: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] }),
        category_ids: '[2]',
        is_active: 'false',
        is_official: 'true',
        seo_title: '',
        seo_description: '  Clean SEO  ',
        remove_cover_image: 'true',
      });
      expect(await validate(fromMultipart)).toHaveLength(0);
      expect(fromMultipart.title).toBe('Updated Multipart');
      expect(fromMultipart.content).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
      expect(fromMultipart.category_ids).toEqual([2]);
      expect(fromMultipart.is_active).toBe(false);
      expect(fromMultipart.is_official).toBe(true);
      expect(fromMultipart.seo_title).toBeNull();
      expect(fromMultipart.seo_description).toBe('Clean SEO');
      expect(fromMultipart.remove_cover_image).toBe(true);
    });

    it('AC-2/AC-5: FindOwnerJournalRequest and IndexJournalRequest transform optional is_official query param', async () => {
      const ownerTrue = plainToInstance(FindOwnerJournalRequest, { is_official: 'true' });
      expect(await validate(ownerTrue)).toHaveLength(0);
      expect(ownerTrue.is_official).toBe(true);

      const ownerFalse = plainToInstance(FindOwnerJournalRequest, { is_official: 'false' });
      expect(await validate(ownerFalse)).toHaveLength(0);
      expect(ownerFalse.is_official).toBe(false);

      const ownerOmitted = plainToInstance(FindOwnerJournalRequest, {});
      expect(await validate(ownerOmitted)).toHaveLength(0);
      expect(ownerOmitted.is_official).toBeUndefined();

      const indexOmitted = plainToInstance(IndexJournalRequest, { page: '1', per_page: '10' });
      expect(await validate(indexOmitted)).toHaveLength(0);
      expect(indexOmitted.is_official).toBeUndefined();
    });

    it('AC-2: GET /journals/:slug forwards withNeighbours from NeighboursRequest query param', async () => {
      const service = {
        findPublicBySlug: vi.fn().mockResolvedValue({ id: 1 }),
      };
      const controller = new JournalsController(service as never);

      await controller.findBySlug('launch', { neighbours: true });
      expect(service.findPublicBySlug).toHaveBeenCalledWith('launch', { withNeighbours: true });

      await controller.findBySlug('launch', { neighbours: false });
      expect(service.findPublicBySlug).toHaveBeenCalledWith('launch', { withNeighbours: false });

      await controller.findBySlug('launch');
      expect(service.findPublicBySlug).toHaveBeenCalledWith('launch', { withNeighbours: false });

      const truthy = plainToInstance(NeighboursRequest, { neighbours: 'true' });
      expect(await validate(truthy)).toHaveLength(0);
      expect(truthy.neighbours).toBe(true);

      const falsy = plainToInstance(NeighboursRequest, { neighbours: 'false' });
      expect(await validate(falsy)).toHaveLength(0);
      expect(falsy.neighbours).toBe(false);

      const empty = plainToInstance(NeighboursRequest, {});
      expect(await validate(empty)).toHaveLength(0);
      expect(empty.neighbours).toBeUndefined();
    });
  });
});
