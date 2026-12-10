import { Module } from '@nestjs/common';
import { CaptionsModule } from '../captions/captions.module.js';
import { MediasoupModule } from '../mediasoup/mediasoup.module.js';
import { RoomModule } from '../rooms/room.module.js';
import { CallGateway } from './call.gateway.js';

@Module({
  imports: [RoomModule, MediasoupModule, CaptionsModule],
  providers: [CallGateway],
})
export class CallModule {}
