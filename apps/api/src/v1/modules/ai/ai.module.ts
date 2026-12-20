import { Module } from '@nestjs/common';
import { AiSeoService } from '@repo/ai/services/ai-seo-service';
import { AiModerationService } from '@repo/ai/services/ai-moderation-service';

// Both services call the AI SDK with `getAiModel()`, resolved on their first call: building the
// module needs no OpenAI credentials.
@Module({
  providers: [
    {
      provide: AiSeoService,
      useFactory: () => AiSeoService.instance(),
    },
    {
      provide: AiModerationService,
      useFactory: () => AiModerationService.instance(),
    },
  ],
  exports: [AiSeoService, AiModerationService],
})
export class AiModule { }
