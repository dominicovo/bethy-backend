import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator';
import { MessagesService } from './messages.service';
import { CreateMessageDto } from './dto/create-message.dto';
import { UploadService } from '../upload/upload.service';
import type { MessageFolder } from './schemas/message.schema';

@ApiTags('inbox')
@ApiBearerAuth()
@Controller('messages')
export class MessagesController {
  constructor(
    private messagesService: MessagesService,
    private uploadService: UploadService,
  ) {}

  @Get()
  findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query('folder') folder?: MessageFolder,
    @Query('toUserId') toUserId?: string,
  ) {
    return this.messagesService.findAll(user.userId, folder, toUserId);
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.messagesService.findOne(id, user.userId);
  }

  @Post()
  send(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateMessageDto) {
    return this.messagesService.send(user.userId, dto);
  }

  @Patch(':id/star')
  star(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.messagesService.toggleStar(id, user.userId);
  }

  @Patch(':id/archive')
  archive(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.messagesService.archive(id, user.userId);
  }

  @Patch(':id/trash')
  trash(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.messagesService.moveToTrash(id, user.userId);
  }

  @Post(':id/attachments')
  @UseInterceptors(FileInterceptor('file'))
  async addAttachment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file provided');
    const { url } = await this.uploadService.uploadFile(
      file.buffer,
      'inbox-attachments',
    );
    return this.messagesService.addAttachment(id, user.userId, url);
  }
}
