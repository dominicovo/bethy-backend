import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type MessageDocument = Message & Document;
export type MessageFolder = 'inbox' | 'sent' | 'drafts' | 'archive' | 'trash';
export type MessageLabel =
  'Project' | 'Client' | 'Meeting' | 'GitHub' | 'Update' | 'Strategy';

@Schema({ timestamps: true })
export class Message {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  fromUserId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  toUserId: Types.ObjectId;

  @Prop({ required: true })
  subject: string;

  @Prop({ required: true })
  body: string;

  @Prop({
    type: String,
    enum: ['inbox', 'sent', 'drafts', 'archive', 'trash'],
    required: true,
  })
  folder: MessageFolder;

  @Prop({ default: false })
  read: boolean;

  @Prop({ default: false })
  starred: boolean;

  @Prop({
    type: String,
    enum: ['Project', 'Client', 'Meeting', 'GitHub', 'Update', 'Strategy'],
  })
  label?: MessageLabel;

  @Prop({ type: [String], default: [] })
  attachments: string[];
}

export const MessageSchema = SchemaFactory.createForClass(Message);
