import { Test } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { AiAssistantService } from './ai-assistant.service';
import { AiConversation } from './schemas/ai-conversation.schema';
import { AiMessage } from './schemas/ai-message.schema';
import { AnthropicService } from './anthropic.service';
import { PropertiesService } from '../properties/properties.service';
import { TenantsService } from '../tenants/tenants.service';
import { MaintenanceService } from '../maintenance/maintenance.service';
import { MaintenanceStatus } from '../maintenance/schemas/maintenance-request.schema';

describe('AiAssistantService', () => {
  let service: AiAssistantService;
  const conversationModel = { create: jest.fn(), findById: jest.fn() };
  const messageModel = { create: jest.fn(), find: jest.fn() };
  const anthropicService = { sendMessage: jest.fn() };
  const propertiesService = { findAll: jest.fn() };
  const tenantsService = { findAll: jest.fn() };
  const maintenanceService = { list: jest.fn() };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        AiAssistantService,
        {
          provide: getModelToken(AiConversation.name),
          useValue: conversationModel,
        },
        { provide: getModelToken(AiMessage.name), useValue: messageModel },
        { provide: AnthropicService, useValue: anthropicService },
        { provide: PropertiesService, useValue: propertiesService },
        { provide: TenantsService, useValue: tenantsService },
        { provide: MaintenanceService, useValue: maintenanceService },
      ],
    }).compile();
    service = module.get(AiAssistantService);
    jest.clearAllMocks();
  });

  describe('createConversation', () => {
    it('creates a conversation for the given user with a default title', async () => {
      conversationModel.create.mockResolvedValue({
        userId: 'user-1',
        title: 'New conversation',
      });

      await service.createConversation('user-1');

      expect(conversationModel.create).toHaveBeenCalledWith({
        userId: 'user-1',
        title: 'New conversation',
      });
    });

    it('uses the provided title when given', async () => {
      conversationModel.create.mockResolvedValue({});

      await service.createConversation('user-1', 'Rent question');

      expect(conversationModel.create).toHaveBeenCalledWith({
        userId: 'user-1',
        title: 'Rent question',
      });
    });
  });

  describe('listMessages', () => {
    it('returns messages when the requesting user owns the conversation', async () => {
      conversationModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ userId: 'user-1' }),
      });
      const messages = [{ role: 'user', content: 'hi' }];
      messageModel.find.mockReturnValue({
        sort: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue(messages),
        }),
      });

      const result = await service.listMessages('conv-1', 'user-1');

      expect(result).toBe(messages);
      expect(messageModel.find).toHaveBeenCalledWith({
        conversationId: 'conv-1',
      });
    });

    it('throws NotFoundException when the conversation does not exist', async () => {
      conversationModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });

      await expect(service.listMessages('conv-1', 'user-1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws ForbiddenException when the conversation belongs to a different user', async () => {
      conversationModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ userId: 'someone-else' }),
      });

      await expect(service.listMessages('conv-1', 'user-1')).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('buildSystemPrompt', () => {
    it('summarizes portfolio counts, at-risk tenants, and open maintenance requests', async () => {
      propertiesService.findAll.mockResolvedValue([
        { status: 'Occupied' },
        { status: 'Vacant' },
      ]);
      tenantsService.findAll.mockResolvedValue([
        { name: 'Sam', status: 'At risk', rentDueDay: 1 },
        { name: 'Lee', status: 'Current', rentDueDay: 5 },
      ]);
      maintenanceService.list.mockResolvedValue([
        {
          title: 'Leaking tap',
          priority: 'High',
          status: MaintenanceStatus.IN_PROGRESS,
        },
        {
          title: 'Old job',
          priority: 'Low',
          status: MaintenanceStatus.COMPLETED,
        },
      ]);

      const prompt = await service.buildSystemPrompt();

      expect(prompt).toContain('2 total (1 occupied, 1 vacant)');
      expect(prompt).toContain('At-risk tenants (1)');
      expect(prompt).toContain('Sam');
      expect(prompt).toContain('Open maintenance requests (1)');
      expect(prompt).toContain('Leaking tap');
      expect(prompt).not.toContain('Old job');
    });

    it('reports "None" when there are no at-risk tenants or open requests', async () => {
      propertiesService.findAll.mockResolvedValue([]);
      tenantsService.findAll.mockResolvedValue([]);
      maintenanceService.list.mockResolvedValue([]);

      const prompt = await service.buildSystemPrompt();

      expect(prompt).toContain('At-risk tenants (0)');
      expect(prompt).toContain('Open maintenance requests (0)');
      expect(prompt).toContain('None');
    });
  });

  describe('postMessage', () => {
    it('persists the user message, calls Claude with history, and persists the reply', async () => {
      conversationModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ userId: 'user-1' }),
      });
      messageModel.create.mockResolvedValue({});
      messageModel.find.mockReturnValue({
        sort: jest.fn().mockReturnValue({
          exec: jest
            .fn()
            .mockResolvedValue([{ role: 'user', content: 'What is at risk?' }]),
        }),
      });
      propertiesService.findAll.mockResolvedValue([]);
      tenantsService.findAll.mockResolvedValue([]);
      maintenanceService.list.mockResolvedValue([]);
      anthropicService.sendMessage.mockResolvedValue(
        'No tenants are currently at risk.',
      );

      await service.postMessage('conv-1', 'user-1', 'What is at risk?');

      expect(messageModel.create).toHaveBeenCalledWith({
        conversationId: 'conv-1',
        role: 'user',
        content: 'What is at risk?',
      });
      expect(anthropicService.sendMessage).toHaveBeenCalledWith(
        expect.any(String),
        [{ role: 'user', content: 'What is at risk?' }],
      );
      expect(messageModel.create).toHaveBeenCalledWith({
        conversationId: 'conv-1',
        role: 'assistant',
        content: 'No tenants are currently at risk.',
      });
    });

    it('throws ForbiddenException when the conversation belongs to a different user', async () => {
      conversationModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ userId: 'someone-else' }),
      });

      await expect(
        service.postMessage('conv-1', 'user-1', 'hi'),
      ).rejects.toThrow(ForbiddenException);
      expect(messageModel.create).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when the conversation does not exist', async () => {
      conversationModel.findById.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });

      await expect(
        service.postMessage('conv-1', 'user-1', 'hi'),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
