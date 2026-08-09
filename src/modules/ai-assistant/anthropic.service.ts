import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';

export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

@Injectable()
export class AnthropicService {
  private readonly client: Anthropic;
  private readonly model = 'claude-sonnet-4-5';

  constructor(config: ConfigService) {
    this.client = new Anthropic({
      apiKey: config.get<string>('anthropic.apiKey'),
    });
  }

  async sendMessage(
    systemPrompt: string,
    messages: AiChatMessage[],
  ): Promise<string> {
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 1024,
      system: systemPrompt,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
    });

    const textBlock = response.content.find((block) => block.type === 'text');
    return textBlock && 'text' in textBlock ? textBlock.text : '';
  }
}
