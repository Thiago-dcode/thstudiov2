import { Module } from '@nestjs/common';
import { LLMService } from '@repo/backend-lib/services/llm-service';
import { FactoryLLMService } from '@repo/backend-lib/services/llm-service';
import { openAiLLMConfig } from '@repo/backend-lib/config/llm';
import { AiService } from '@repo/backend-lib/services/ai-service';
import { AiModerationService } from '@repo/backend-lib/services/ai-moderation-service';

@Module({
  providers: [
    {
      provide: LLMService,
      useFactory: () => {
        return FactoryLLMService.create(openAiLLMConfig);
      },
    },
    {
      provide: AiService,
      useFactory: (llmService: LLMService) => {
        return AiService.instance(llmService);
      },
      inject: [LLMService],
    },
    {
      provide: AiModerationService,
      useFactory: (llmService: LLMService) => {
        return AiModerationService.instance(llmService);
      },
      inject: [LLMService],
    },
  ],
  exports: [AiService, AiModerationService],
})
export class AiModule { }
