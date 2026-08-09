import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { AnthropicService } from './anthropic.service';

jest.mock('@anthropic-ai/sdk');

describe('AnthropicService', () => {
  let service: AnthropicService;
  let mockCreate: jest.Mock;

  beforeEach(async () => {
    mockCreate = jest.fn();
    (Anthropic as unknown as jest.Mock).mockImplementation(() => ({
      messages: { create: mockCreate },
    }));

    const module = await Test.createTestingModule({
      providers: [
        AnthropicService,
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue('test-api-key') },
        },
      ],
    }).compile();
    service = module.get(AnthropicService);
  });

  it('sends the system prompt and message history to Claude and returns the text reply', async () => {
    mockCreate.mockResolvedValue({
      content: [{ type: 'text', text: 'Hello from Claude' }],
    });

    const result = await service.sendMessage('You are Bethy.', [
      { role: 'user', content: 'hi' },
    ]);

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'claude-sonnet-4-5',
        system: 'You are Bethy.',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    );
    expect(result).toBe('Hello from Claude');
  });

  it('returns an empty string when the response has no text block', async () => {
    mockCreate.mockResolvedValue({ content: [] });

    const result = await service.sendMessage('sys', []);

    expect(result).toBe('');
  });
});
