import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { AiAssistantService } from './ai-assistant.service';
import { CreateConversationDto } from './dto/create-conversation.dto';
import { PostMessageDto } from './dto/post-message.dto';

@ApiTags('ai-assistant')
@ApiBearerAuth()
@Controller('ai-assistant/conversations')
export class AiAssistantController {
  constructor(private aiAssistantService: AiAssistantService) {}

  @Post()
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateConversationDto,
  ) {
    return this.aiAssistantService.createConversation(user.userId, dto.title);
  }

  @Post(':id/messages')
  postMessage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: PostMessageDto,
  ) {
    return this.aiAssistantService.postMessage(id, user.userId, dto.content);
  }

  @Get(':id/messages')
  listMessages(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.aiAssistantService.listMessages(id, user.userId);
  }
}
