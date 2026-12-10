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
import { PUBLIC_READ_THROTTLE } from 'src/common/utils/constants';
import { PortfolioService } from './portfolio.service';
import { CreatePortfolioRequest } from './requests/create-portfolio.request';
import { UpdatePortfolioRequest } from './requests/update-portfolio.request';
import { IndexPortfolioRequest } from './requests/index-portfolio.request';
import { Public } from 'src/common/decorators/public.decorator';
import { IsResourceBlockedPipe } from 'src/pipes/is-resource-blocked.pipe';
import { IMAGE_UPLOAD_OPTIONS } from 'src/common/utils/upload-limits';
import { SortModulesRequest } from 'src/common/requests/sort-modules.request';
import { UpdateModuleStatusRequest } from 'src/common/requests/update-module-status.request';

@Controller('portfolios')
export class PortfolioController {
  constructor(private readonly portfolioService: PortfolioService) { }

  // Per-route rather than on the class: the write endpoints below keep the
  // stricter global defaults.
  @Throttle(PUBLIC_READ_THROTTLE)
  @Public()
  @Get()
  async findAll(@Query() indexPortfolioRequest: IndexPortfolioRequest) {
    return await this.portfolioService.findAll(indexPortfolioRequest);
  }

  @Get('highlight-count')
  async countHighlights() {
    return await this.portfolioService.countHighlights();
  }

  /** The atelier list: the caller's portfolios, empty ones included. Not public. */
  @Get('mine')
  async findAllForOwner(@Query() indexPortfolioRequest: IndexPortfolioRequest) {
    return await this.portfolioService.findAllForOwner(indexPortfolioRequest);
  }

  @Throttle(PUBLIC_READ_THROTTLE)
  @Public()
  @Get('featured')
  async findFeatured() {
    return await this.portfolioService.findFeatured();
  }

  @Post()
  @UseInterceptors(FileInterceptor('thumbnail', IMAGE_UPLOAD_OPTIONS))
  async create(
    @Body() createPortfolioRequest: CreatePortfolioRequest,
    @UploadedFile() thumbnail: Express.Multer.File,
  ) {
    // if(!thumbnail){
    //   throw new BadRequestException('Thumbnail is required');
    // }
    createPortfolioRequest.thumbnail = thumbnail;
    return await this.portfolioService.create(createPortfolioRequest);
  }

  // Declared above `:id` so 'sort' is never parsed as a portfolio id. Owners may reorder blocked
  // portfolios (they still appear in their list), so there is no blocked pipe here.
  @Patch('sort')
  async sort(@Body() request: SortModulesRequest) {
    return await this.portfolioService.updatePositions(request);
  }

  @Patch(':id/status')
  async updateStatus(
    @Param('id', ParseIntPipe, new IsResourceBlockedPipe('portfolios')) id: number,
    @Body() request: UpdateModuleStatusRequest,
  ) {
    return await this.portfolioService.updateStatus(id, request);
  }

  @Patch(':id')
  @UseInterceptors(FileInterceptor('thumbnail', IMAGE_UPLOAD_OPTIONS))
  async update(
    @Param('id', ParseIntPipe, new IsResourceBlockedPipe('portfolios')) id: number,
    @Body() updatePortfolioRequest: UpdatePortfolioRequest,
    @UploadedFile() thumbnail: Express.Multer.File,
  ) {
    updatePortfolioRequest.thumbnail = thumbnail;
    return await this.portfolioService.update(id, updatePortfolioRequest);
  }

  @Delete(':id')
  async delete(@Param('id', ParseIntPipe) id: number) {
    return await this.portfolioService.delete(id);
  }
}
