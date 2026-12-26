import { Module } from '@nestjs/common';
import { LocationController } from './location.controller';
import { LocationService } from './location.service';
import { LocationProcessor } from './location.processor';
import { CountryRepository } from './country.repository';
import { StateRepository } from './state.repository';
import { CityRepository } from './city.repository';
import { LocationRepository } from './location.repository';

@Module({
  imports: [
  ],
  controllers: [LocationController],
  providers: [
    LocationService,
    LocationProcessor,
    CountryRepository,
    StateRepository,
    CityRepository,
    LocationRepository,
  ],
  exports: [LocationService],
})
export class LocationModule {}
