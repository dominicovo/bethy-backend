import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  Message,
  MessageDocument,
  MessageFolder,
} from './schemas/message.schema';
import { CreateMessageDto } from './dto/create-message.dto';

@Injectable()
export class MessagesService {
  constructor(
    @InjectModel(Message.name) private messageModel: Model<MessageDocument>,
  ) {}

  async send(
    fromUserId: string,
    dto: CreateMessageDto,
  ): Promise<MessageDocument> {
    if (dto.draft) {
      return this.messageModel.create({
        fromUserId,
        toUserId: dto.toUserId,
        subject: dto.subject,
        body: dto.body,
        label: dto.label,
        folder: 'drafts',
        read: true,
      });
    }

    // Two independent documents, per the design note: the sender's "sent"
    // copy and the recipient's "inbox" copy must be mutable independently
    // (read/starred/folder), so they cannot be a single shared document.
    const [sentCopy] = await Promise.all([
      this.messageModel.create({
        fromUserId,
        toUserId: dto.toUserId,
        subject: dto.subject,
        body: dto.body,
        label: dto.label,
        folder: 'sent',
        read: true,
      }),
      this.messageModel.create({
        fromUserId,
        toUserId: dto.toUserId,
        subject: dto.subject,
        body: dto.body,
        label: dto.label,
        folder: 'inbox',
        read: false,
      }),
    ]);

    return sentCopy;
  }

  findAll(
    currentUserId: string,
    folder?: MessageFolder,
    toUserId?: string,
  ): Promise<MessageDocument[]> {
    const query: Record<string, unknown> = {};

    if (folder === 'sent' || folder === 'drafts') {
      query.fromUserId = currentUserId;
      query.folder = folder;
    } else {
      query.toUserId = toUserId ?? currentUserId;
      if (folder) query.folder = folder;
    }

    return this.messageModel.find(query).sort({ createdAt: -1 }).exec();
  }

  async findOne(id: string, currentUserId: string): Promise<MessageDocument> {
    const message = await this.assertParticipant(id, currentUserId);
    if (message.toUserId.toString() === currentUserId && !message.read) {
      message.read = true;
      await message.save();
    }
    return message;
  }

  async toggleStar(
    id: string,
    currentUserId: string,
  ): Promise<MessageDocument> {
    const message = await this.assertParticipant(id, currentUserId);
    message.starred = !message.starred;
    return message.save();
  }

  async archive(id: string, currentUserId: string): Promise<MessageDocument> {
    const message = await this.assertParticipant(id, currentUserId);
    message.folder = 'archive';
    return message.save();
  }

  async moveToTrash(
    id: string,
    currentUserId: string,
  ): Promise<MessageDocument> {
    const message = await this.assertParticipant(id, currentUserId);
    message.folder = 'trash';
    return message.save();
  }

  async addAttachment(
    id: string,
    currentUserId: string,
    url: string,
  ): Promise<MessageDocument> {
    const message = await this.assertParticipant(id, currentUserId);
    message.attachments.push(url);
    return message.save();
  }

  protected async assertParticipant(
    id: string,
    currentUserId: string,
  ): Promise<MessageDocument> {
    const message = await this.messageModel.findById(id).exec();
    if (!message) throw new NotFoundException('Message not found');
    if (
      message.fromUserId.toString() !== currentUserId &&
      message.toUserId.toString() !== currentUserId
    ) {
      throw new ForbiddenException('Not a participant in this message');
    }
    return message;
  }
}
