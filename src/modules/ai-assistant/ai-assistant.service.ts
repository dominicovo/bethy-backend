import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  AiConversation,
  AiConversationDocument,
} from './schemas/ai-conversation.schema';
import { AiMessage, AiMessageDocument } from './schemas/ai-message.schema';
import { AnthropicService } from './anthropic.service';
import { PropertiesService } from '../properties/properties.service';
import { TenantsService } from '../tenants/tenants.service';
import { MaintenanceService } from '../maintenance/maintenance.service';
import type { PropertyDocument } from '../properties/schemas/property.schema';
import type { TenantDocument } from '../tenants/schemas/tenant.schema';
import { MaintenanceStatus } from '../maintenance/schemas/maintenance-request.schema';
import type { MaintenanceRequestDocument } from '../maintenance/schemas/maintenance-request.schema';

@Injectable()
export class AiAssistantService {
  constructor(
    @InjectModel(AiConversation.name)
    private conversationModel: Model<AiConversationDocument>,
    @InjectModel(AiMessage.name) private messageModel: Model<AiMessageDocument>,
    private anthropicService: AnthropicService,
    private propertiesService: PropertiesService,
    private tenantsService: TenantsService,
    private maintenanceService: MaintenanceService,
  ) {}

  createConversation(
    userId: string,
    title?: string,
  ): Promise<AiConversationDocument> {
    return this.conversationModel.create({
      userId,
      title: title ?? 'New conversation',
    });
  }

  private async assertOwnedConversation(
    conversationId: string,
    userId: string,
  ): Promise<AiConversationDocument> {
    const conversation = await this.conversationModel
      .findById(conversationId)
      .exec();
    if (!conversation) throw new NotFoundException('Conversation not found');
    if (conversation.userId.toString() !== userId) {
      throw new ForbiddenException('Not the owner of this conversation');
    }
    return conversation;
  }

  async listMessages(
    conversationId: string,
    userId: string,
  ): Promise<AiMessageDocument[]> {
    await this.assertOwnedConversation(conversationId, userId);
    return this.messageModel
      .find({ conversationId })
      .sort({ createdAt: 1 })
      .exec();
  }

  async buildSystemPrompt(): Promise<string> {
    const [properties, tenants, maintenanceRequests] = await Promise.all([
      this.propertiesService.findAll(),
      this.tenantsService.findAll(),
      this.maintenanceService.list({}),
    ]);

    const occupied = properties.filter(
      (p: PropertyDocument) => p.status === 'Occupied',
    ).length;
    const vacant = properties.filter(
      (p: PropertyDocument) => p.status === 'Vacant',
    ).length;
    const atRiskTenants = tenants.filter(
      (t: TenantDocument) => t.status === 'At risk',
    );
    const openRequests = maintenanceRequests.filter(
      (m: MaintenanceRequestDocument) =>
        m.status !== MaintenanceStatus.COMPLETED,
    );

    const atRiskLines = atRiskTenants.length
      ? atRiskTenants
          .map(
            (t: TenantDocument) => `- ${t.name} (rent due day ${t.rentDueDay})`,
          )
          .join('\n')
      : 'None';

    const openRequestLines = openRequests.length
      ? openRequests
          .map(
            (m: MaintenanceRequestDocument) =>
              `- ${m.title} [${m.priority}] status: ${m.status}`,
          )
          .join('\n')
      : 'None';

    return [
      'You are Bethy, an AI assistant embedded in a property-management SaaS. Ground every answer in the live portfolio data below and suggest concrete in-app actions where relevant.',
      '',
      `Properties: ${properties.length} total (${occupied} occupied, ${vacant} vacant).`,
      `Tenants: ${tenants.length} total.`,
      '',
      `At-risk tenants (${atRiskTenants.length}):`,
      atRiskLines,
      '',
      `Open maintenance requests (${openRequests.length}):`,
      openRequestLines,
    ].join('\n');
  }

  async postMessage(
    conversationId: string,
    userId: string,
    content: string,
  ): Promise<AiMessageDocument> {
    await this.assertOwnedConversation(conversationId, userId);

    await this.messageModel.create({ conversationId, role: 'user', content });

    const history = await this.messageModel
      .find({ conversationId })
      .sort({ createdAt: 1 })
      .exec();
    const systemPrompt = await this.buildSystemPrompt();

    const reply = await this.anthropicService.sendMessage(
      systemPrompt,
      history.map((m) => ({ role: m.role, content: m.content })),
    );

    return this.messageModel.create({
      conversationId,
      role: 'assistant',
      content: reply,
    });
  }
}
