import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle } from '@nestjs/throttler';
import type {
  FullJournal,
  JournalCategoryFilterItem,
  JournalListItem,
  PublicFullJournal,
} from '@repo/common-lib/types/journal';
import { Public } from 'src/common/decorators/public.decorator';
import { NeighboursRequest } from 'src/common/requests/neighbours.request';
import { PUBLIC_READ_THROTTLE } from 'src/common/utils/constants';
import { IMAGE_UPLOAD_OPTIONS } from 'src/common/utils/upload-limits';
import { IsUserOwnerPipe } from 'src/pipes/is-user-owner';
import { JournalsService } from './journals.service';
import { CreateJournalRequest } from './requests/create-journal.request';
import {
  FindOwnerJournalRequest,
  IndexJournalRequest,
  IndexPublicJournalRequest,
} from './requests/index-journal.request';
import { UpdateJournalRequest } from './requests/update-journal.request';

@Controller('journals')
export class JournalsController {
  constructor(private readonly journalsService: JournalsService) {}

  @Throttle(PUBLIC_READ_THROTTLE)
  @Public()
  @Get()
  async findAll(@Query() query: IndexPublicJournalRequest): Promise<JournalListItem[]> {
    return await this.journalsService.findAllPublic(query);
  }

  /** Category tabs for the public index. Declared before `:slug` so it is not read as a slug. */
  @Throttle(PUBLIC_READ_THROTTLE)
  @Public()
  @Get('categories')
  async findPublicCategories(): Promise<JournalCategoryFilterItem[]> {
    return await this.journalsService.findPublicCategories();
  }

  /** Atelier list: all journals owned by the session user (official + non-official, active + drafts). */
  @Get('mine')
  async findAllForOwner(@Query() query: IndexJournalRequest): Promise<JournalListItem[]> {
    return await this.journalsService.findAllForOwner(query);
  }

  /** Atelier single read: owned journal by slug (official + non-official, active + drafts). */
  @Get('mine/:slug')
  async findOneForOwner(
    @Param('slug') slug: string,
    @Query() query?: FindOwnerJournalRequest,
  ): Promise<FullJournal> {
    return await this.journalsService.findOneForOwner(slug, query);
  }

  @Throttle(PUBLIC_READ_THROTTLE)
  @Public()
  @Get(':slug')
  async findBySlug(
    @Param('slug') slug: string,
    @Query() query?: NeighboursRequest,
  ): Promise<FullJournal | PublicFullJournal> {
    return await this.journalsService.findPublicBySlug(slug, {
      withNeighbours: query?.neighbours === true,
    });
  }

  @Post()
  @UseInterceptors(FileInterceptor('cover_image', IMAGE_UPLOAD_OPTIONS))
  async create(
    @Body() body: CreateJournalRequest,
    @UploadedFile() coverImageFile?: Express.Multer.File,
  ): Promise<FullJournal> {
    if (coverImageFile) {
      return await this.journalsService.create(body, coverImageFile);
    }
    return await this.journalsService.create(body);
  }

  @Patch(':id')
  @UseInterceptors(FileInterceptor('cover_image', IMAGE_UPLOAD_OPTIONS))
  async update(
    @Param('id', ParseIntPipe, IsUserOwnerPipe('journals')) id: number,
    @Body() body: UpdateJournalRequest,
    @UploadedFile() coverImageFile?: Express.Multer.File,
  ): Promise<FullJournal> {
    if (coverImageFile) {
      return await this.journalsService.update(id, body, coverImageFile);
    }
    return await this.journalsService.update(id, body);
  }

  @Delete(':id')
  async delete(
    @Param('id', ParseIntPipe, IsUserOwnerPipe('journals')) id: number,
  ): Promise<{ deleted: true }> {
    return await this.journalsService.delete(id);
  }
}
