import { IsOptional } from 'class-validator';
import { ToBoolean } from 'src/common/decorators/to-boolean.decorator';

/** Opt-in `?neighbours=true` on a public by-slug read: adds the item's prev/next in its artist's list. */
export class NeighboursRequest {
  @IsOptional()
  @ToBoolean()
  neighbours?: boolean;
}
