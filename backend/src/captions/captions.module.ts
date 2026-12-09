import { Module } from '@nestjs/common';
import { MediasoupModule } from '../mediasoup/mediasoup.module.js';
import { CaptionsService } from './captions.service.js';
import { TranscriptService } from './transcript.service.js';

@Module({
  imports: [MediasoupModule],
  providers: [CaptionsService, TranscriptService],
  exports: [CaptionsService, TranscriptService],
})
export class CaptionsModule {}
