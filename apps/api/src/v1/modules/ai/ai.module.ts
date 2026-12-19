import { Module } from '@nestjs/common';
import { AiService } from '@repo/ai/services/ai-service';
import { AiModerationService } from '@repo/ai/services/ai-moderation-service';

// Both services call the AI SDK with `getAiModel()`, resolved on their first call: building the
// module needs no OpenAI credentials.
@Module({
  providers: [
    {
      provide: AiService,
      useFactory: () => AiService.instance(),
    },
    {
      provide: AiModerationService,
      useFactory: () => AiModerationService.instance(),
    },
  ],
  exports: [AiService, AiModerationService],
})
export class AiModule { }
