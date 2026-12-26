import { Injectable } from '@nestjs/common';
import {
  JOB_CREATE_OR_UPDATE_LOCATION,
} from '@repo/common-lib/constants/queues';
import type {
  City,
  Country,
  CreateOrUpdateLocationPayload,
  State,
} from '@repo/common-lib/types/location';
import { LocationService } from './location.service';
import { QueueConsumer } from 'src/common/messaging/queue-consumer';
import { locationQueue, type LocationJobs } from '@repo/messaging/queues';
import type { JobHandlers } from '@repo/messaging/services/message-service';
import { apiLogger } from 'src/common/services/request.service';

@Injectable()
export class LocationProcessor extends QueueConsumer<LocationJobs> {
  readonly queue = locationQueue;
  constructor(
    private readonly locationService: LocationService,
  ) {
    super();
  }

  readonly handlers: JobHandlers<LocationJobs> = {
    [JOB_CREATE_OR_UPDATE_LOCATION]: (job) => this.createOrUpdateLocation(job.payload),
  };

  private async createOrUpdateLocation(data: CreateOrUpdateLocationPayload): Promise<{
    country: Country;
    state?: State;
    city?: City;
  }> {
    // A literal channel, not the queue constant: channels are a closed set named after the module.
    const log = apiLogger('locations', { operation: JOB_CREATE_OR_UPDATE_LOCATION });
    log.info('Create or update location payload', { payload: data });

    try {
      const { country, state, city } = await this.locationService.upsertHierarchy(data);

      log.info('Location upsert completed', {
        country_id: country.id,
        state_id: state?.id,
        city_id: city?.id,
      });

      return { country, state, city };
    } catch (error) {
      log.error(
        `Failed to create or update location: ${error instanceof Error ? error.message : 'Unknown error'}`,
        error,
      );
      throw error;
    }
  }
}
