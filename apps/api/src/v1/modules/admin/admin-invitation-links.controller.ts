import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { AdminGuard } from 'src/common/guards/admin.guard';
import { InvitationLinkService } from '../invitation-links/invitation-link.service';
import { CreateInvitationLinkRequest } from '../invitation-links/requests/create-invitation-link.request';
import { IndexInvitationLinkRequest } from '../invitation-links/requests/index-invitation-link.request';
import { getConfigValue } from '@repo/common-lib/config/utils';
import { AdminInvitationLinksService } from './admin-invitation-links.service';

/** The registration URL a link is shared with; the admin list and the create response both carry it. */
const withUrl = <T extends { code: string }>(il: T) => ({
  ...il,
  url: getConfigValue('app').url + `/auth/register?ref=${il.code}`,
});

@Controller('invitation-links')
@UseGuards(AdminGuard)
export class AdminInvitationLinksController {
  constructor(
    private readonly invitationLinkService: InvitationLinkService,
    private readonly adminInvitationLinksService: AdminInvitationLinksService,
  ) { }

  @Get()
  async findAll(@Query() query: IndexInvitationLinkRequest) {
    return (await this.invitationLinkService.findAll(query)).map(withUrl);
  }

  @Post()
  async create(@Body() body: CreateInvitationLinkRequest) {
    return withUrl(await this.adminInvitationLinksService.create(body));
  }
}
