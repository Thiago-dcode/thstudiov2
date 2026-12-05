import { Injectable, PipeTransform, UnauthorizedException } from '@nestjs/common';
import { RequestService } from 'src/common/services/request.service';

/** Allows a user path id only when it exactly matches the authenticated caller's id. */
@Injectable()
export class IsUserIdOwnerPipe implements PipeTransform<number> {
  constructor(private readonly requestService: RequestService) { }

  async transform(value: number): Promise<number> {
    if (this.requestService.user?.id !== value) {
      throw new UnauthorizedException('Not authorized');
    }

    return value;
  }
}
