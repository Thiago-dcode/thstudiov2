import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type {
  FullJournal,
  JournalCategoryFilterItem,
  JournalListItem,
  PublicFullJournal,
} from '@repo/common-lib/types/journal';
import { Public } from 'src/common/decorators/public.decorator';
import { PublicArtistGuard } from 'src/common/guards/public-artist.guard';
import { NeighboursRequest } from 'src/common/requests/neighbours.request';
import { PUBLIC_READ_THROTTLE } from 'src/common/utils/constants';
import { JournalsService } from './journals.service';
import { IndexPublicJournalRequest } from './requests/index-journal.request';

@Throttle(PUBLIC_READ_THROTTLE)
@UseGuards(PublicArtistGuard)
@Controller('users')
export class UserJournalsController {
  constructor(private readonly journalsService: JournalsService) {}

  @Public()
  @Get(':username/journals')
  async findAllByUsername(
    @Param('username') username: string,
    @Query() query: IndexPublicJournalRequest,
  ): Promise<JournalListItem[]> {
    return await this.journalsService.findAllByUsername(username, query);
  }

  /** Sibling path (not `journals/categories`) so an entry slug `categories` is never shadowed. */
  @Public()
  @Get(':username/journal-categories')
  async findCategoriesByUsername(
    @Param('username') username: string,
  ): Promise<JournalCategoryFilterItem[]> {
    return await this.journalsService.findCategoriesByUsername(username);
  }

  @Public()
  @Get(':username/journals/:slug')
  async findByUsernameAndSlug(
    @Param('username') username: string,
    @Param('slug') slug: string,
    @Query() query?: NeighboursRequest,
  ): Promise<FullJournal | PublicFullJournal> {
    return await this.journalsService.findByUsernameAndSlug(username, slug, {
      withNeighbours: query?.neighbours === true,
    });
  }
}
