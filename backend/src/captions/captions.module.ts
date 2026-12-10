import { Module } from '@nestjs/common';
import { MediasoupModule } from '../mediasoup/mediasoup.module.js';
import { CaptionsService } from './captions.service.js';

@Module({
  imports: [MediasoupModule],
  providers: [CaptionsService],
  exports: [CaptionsService],
})
export class CaptionsModule {}
