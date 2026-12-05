import { Module } from '@nestjs/common';
import { MapsModule } from '../../core/maps/maps.module';
import { DiscoveryModule } from '../discovery/discovery.module';
import { MyRoutesController, RoutesController } from './routes.controller';
import { RoutesService } from './routes.service';

/** Smart Explorer Route (BE-023): owns route_previews and route_plans. */
@Module({
  imports: [DiscoveryModule, MapsModule],
  controllers: [RoutesController, MyRoutesController],
  providers: [RoutesService],
  exports: [RoutesService],
})
export class RoutesModule {}
