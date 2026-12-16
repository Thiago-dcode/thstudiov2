import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { FullJournal, JournalListItem, PublicFullJournal } from '@repo/common-lib/types/journal';
import { Public } from 'src/common/decorators/public.decorator';
import { PublicArtistGuard } from 'src/common/guards/public-artist.guard';
import { NeighboursRequest } from 'src/common/requests/neighbours.request';
import { PUBLIC_READ_THROTTLE } from 'src/common/utils/constants';
import { JournalsService } from './journals.service';
import { IndexJournalRequest } from './requests/index-journal.request';

@Throttle(PUBLIC_READ_THROTTLE)
@UseGuards(PublicArtistGuard)
@Controller('users')
export class UserJournalsController {
  constructor(private readonly journalsService: JournalsService) {}

  @Public()
  @Get(':username/journals')
  async findAllByUsername(
    @Param('username') username: string,
    @Query() query: IndexJournalRequest,
  ): Promise<JournalListItem[]> {
    return await this.journalsService.findAllByUsername(username, query);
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
