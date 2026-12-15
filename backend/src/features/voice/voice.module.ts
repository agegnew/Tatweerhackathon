import { Module } from '@nestjs/common';
import { VoiceController } from './voice.controller';

/** Talk to Liwa: Fish Audio speech for guide replies (FishAudio comes from the global IntegrationsModule). */
@Module({ controllers: [VoiceController] })
export class VoiceModule {}
